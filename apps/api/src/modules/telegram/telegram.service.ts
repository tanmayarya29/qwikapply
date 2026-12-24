import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import * as TelegramBot from "node-telegram-bot-api";
import { randomBytes } from "crypto";
import { EphemeralStoreService } from "../../common/ephemeral/ephemeral-store.service";
import { APPLIED_STATUSES } from "../applications/statuses";

const LINK_TOKEN_TTL_SECONDS = 15 * 60;
const LINK_TOKEN_PREFIX = "tg-link:";

/**
 * Telegram service: account linking, status commands and one-way alerts/notifications.
 * It never waits for a reply: anything that needs the user goes to the Inbox.
 */
@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private bot: TelegramBot | null = null;
  private userChatIds = new Map<string, number>(); // userId -> chatId

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  async onModuleInit() {
    const token = this.config.get<string>("TELEGRAM_BOT_TOKEN");
    if (!token) {
      this.logger.warn(
        "TELEGRAM_BOT_TOKEN not set — notifications disabled",
      );
      return;
    }

    // One poller per bot token: only the background (worker/all) process polls; api instances just send.
    const role = (process.env.ROLE ?? 'all').trim();
    const polling = role !== 'api';
    this.bot = new TelegramBot(token, { polling });
    this.setupHandlers();

    // Load existing chat IDs from DB to survive server restarts
    try {
      const users = await this.prisma.user.findMany({
        where: { telegramChatId: { not: null } },
        select: { id: true, telegramChatId: true },
      });

      for (const user of users) {
        if (user.telegramChatId) {
          this.userChatIds.set(user.id, parseInt(user.telegramChatId));
        }
      }
      this.logger.log(
        `Telegram bot started (polling mode). Loaded ${users.length} linked users.`,
      );
    } catch (err: any) {
      this.logger.error(`Failed to load linked Telegram users: ${err.message}`);
    }
  }

  async onModuleDestroy() {
    if (this.bot) {
      await this.bot.stopPolling();
    }
  }

  private setupHandlers() {
    if (!this.bot) return;

    // /start — link user to their Telegram
    this.bot.onText(/\/start(.*)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const linkToken = match?.[1]?.trim();

      if (linkToken) {
        // Single-use random token issued by the API for an authenticated user
        const linkedUserId = await this.ephemeral.consume(
          `${LINK_TOKEN_PREFIX}${linkToken}`,
        );
        if (!linkedUserId || !(await this.linkUser(linkedUserId, chatId))) {
          await this.bot!.sendMessage(
            chatId,
            "❌ This link is invalid or has expired. Please generate a new one from the dashboard Settings page.",
          );
          return;
        }
        await this.bot!.sendMessage(
          chatId,
          "✅ *QwikApply linked!*\n\nYou'll receive notifications here when applications are submitted or need you.\n\nCommands:\n/status — Current agent status\n/stats — Today's statistics",
          { parse_mode: "Markdown" },
        );
      } else {
        await this.bot!.sendMessage(
          chatId,
          "👋 Welcome to *QwikApply*!\n\nLink your account from the dashboard Settings page to receive notifications here.",
          { parse_mode: "Markdown" },
        );
      }
    });

    // /status command
    this.bot.onText(/\/status/, async (msg) => {
      const userId = await this.getUserIdByChatId(msg.chat.id);
      if (!userId) {
        await this.replyNotLinked(msg.chat.id);
        return;
      }
      const stats = await this.getQuickStats(userId);
      await this.bot!.sendMessage(msg.chat.id, stats, {
        parse_mode: "Markdown",
      });
    });

    // /stats command
    this.bot.onText(/\/stats/, async (msg) => {
      const userId = await this.getUserIdByChatId(msg.chat.id);
      if (!userId) return this.replyNotLinked(msg.chat.id);
      const stats = await this.getQuickStats(userId);
      await this.bot!.sendMessage(msg.chat.id, stats, {
        parse_mode: "Markdown",
      });
    });
  }

  // ---- Public API ----

  /**
   * Send a status alert (no response needed).
   */
  async sendAlert(userId: string, message: string): Promise<void> {
    const chatId = this.userChatIds.get(userId);
    if (!chatId || !this.bot) return;

    await this.bot.sendMessage(chatId, message, { parse_mode: "Markdown" });
  }

  /** True when the bot is running and can send messages. */
  isEnabled(): boolean {
    return !!this.bot;
  }

  /**
   * Send to a known chat id (e.g. User.telegramChatId from the DB), without relying on the
   * in-memory user->chat map. Throws if the bot is disabled so callers can log the failure.
   */
  async sendToChat(chatId: string, message: string, opts: { markdown?: boolean } = {}): Promise<void> {
    if (!this.bot) throw new Error("Telegram bot is not configured");
    await this.bot.sendMessage(chatId, message, opts.markdown ? { parse_mode: "Markdown" } : {});
  }

  /**
   * Creates a single-use, random link token for an existing, authenticated
   * user. Stored server-side for 15 minutes; /start <token> consumes it.
   */
  async createLinkToken(userId: string): Promise<string> {
    const token = randomBytes(32).toString("hex");
    await this.ephemeral.set(
      `${LINK_TOKEN_PREFIX}${token}`,
      userId,
      LINK_TOKEN_TTL_SECONDS,
    );
    return token;
  }

  async unlinkUser(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { telegramChatId: null },
    });
    this.userChatIds.delete(userId);
  }

  getBotUsername(): string | null {
    return this.config.get<string>("TELEGRAM_BOT_USERNAME") || null;
  }

  /** Links a chat to an EXISTING user. Never creates users. */
  private async linkUser(userId: string, chatId: number): Promise<boolean> {
    const chatIdStr = chatId.toString();

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      this.logger.warn("Link token resolved to a user that no longer exists");
      return false;
    }

    // A chat may only be linked to one user
    const existingUserWithChat = await this.prisma.user.findUnique({
      where: { telegramChatId: chatIdStr },
    });
    if (existingUserWithChat && existingUserWithChat.id !== userId) {
      this.logger.log(
        `Unlinking Telegram from old user ${existingUserWithChat.id}`,
      );
      await this.prisma.user.update({
        where: { id: existingUserWithChat.id },
        data: { telegramChatId: null },
      });
      this.userChatIds.delete(existingUserWithChat.id);
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { telegramChatId: chatIdStr },
    });
    this.userChatIds.set(userId, chatId);

    this.logger.log(
      `Linked user ${userId.substring(0, 8)} to Telegram chat ${chatId}`,
    );
    return true;
  }

  private async replyNotLinked(chatId: number) {
    await this.bot?.sendMessage(
      chatId,
      "Please link your account first: open the QwikApply dashboard Settings page and use the Telegram link.",
    );
  }

  private async getUserIdByChatId(chatId: number): Promise<string | null> {
    // Check cache first
    for (const [userId, cid] of this.userChatIds) {
      if (cid === chatId) return userId;
    }

    // Check DB
    const user = await this.prisma.user.findUnique({
      where: { telegramChatId: chatId.toString() },
      select: { id: true },
    });

    return user?.id ?? null;
  }

  private async getQuickStats(userId: string): Promise<string> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [todayApps, totalApps, interviews] = await Promise.all([
      this.prisma.application.count({
        where: { userId, status: { in: APPLIED_STATUSES }, appliedAt: { gte: today } },
      }),
      this.prisma.application.count({ where: { userId } }),
      this.prisma.application.count({ where: { userId, status: "interviewing" } }),
    ]);

    return (
      `📊 *QwikApply Status*\n\n` +
      `Today: *${todayApps}* applications\n` +
      `Total: *${totalApps}* applications\n` +
      `Interviews: *${interviews}*`
    );
  }
}
