import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import * as TelegramBot from "node-telegram-bot-api";
import { randomBytes } from "crypto";
import { EncryptionService } from "../../common/crypto/encryption.service";
import { EphemeralStoreService } from "../../common/ephemeral/ephemeral-store.service";
import { APPLIED_STATUSES } from "../applications/statuses";

const LINK_TOKEN_TTL_SECONDS = 15 * 60;
const LINK_TOKEN_PREFIX = "tg-link:";
const TOKEN_KEY = "telegram_bot_token";
const TOKEN_SHAPE = /^\d{6,12}:[A-Za-z0-9_-]{30,50}$/;
/** How often a process without a bot looks for a token that was entered in Settings, possibly in another process. */
const TOKEN_CHECK_MS = 60_000;

export interface TelegramButton {
  text: string;
  /** Sent back when pressed; at most 64 bytes. */
  data?: string;
  url?: string;
}

/** Something the user typed, or a button they pressed, in the chat linked to their account. */
export interface TelegramReply {
  userId: string;
  chatId: string;
  messageId: number;
  text?: string;
  /** The message they replied to, when they used Reply. */
  replyTo?: number;
  /** A pressed button's data; `messageId` is then the message with the button. */
  pressed?: string;
}

export type TelegramReplyHandler = (r: TelegramReply) => Promise<void>;

/**
 * Telegram service: account linking, status commands, alerts, and passing on what a linked user types or presses.
 */
@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private bot: TelegramBot | null = null;
  private username: string | null = null;
  /** Another program is reading this bot's messages, so Telegram gives us none. */
  private conflict = false;
  private tokenCheck: NodeJS.Timeout | null = null;
  private userChatIds = new Map<string, number>(); // userId -> chatId
  private replyHandler: TelegramReplyHandler | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly encryption: EncryptionService,
  ) {}

  async onModuleInit() {
    await this.startFromSavedToken();
    if (this.bot) return;
    this.logger.warn("No Telegram bot token yet, so Telegram messages are off");
    this.tokenCheck = setInterval(() => void this.startFromSavedToken(), TOKEN_CHECK_MS);
    this.tokenCheck.unref?.();
  }

  async onModuleDestroy() {
    if (this.tokenCheck) clearInterval(this.tokenCheck);
    await this.stopBot();
  }

  private async startFromSavedToken(): Promise<void> {
    if (this.bot) return;
    try {
      const token = this.config.get<string>("TELEGRAM_BOT_TOKEN") || (await this.savedToken());
      if (token) await this.startBot(token);
    } catch (err: any) {
      this.logger.error(`Could not start the Telegram bot: ${this.reason(err)}`);
    }
  }

  private async savedToken(): Promise<string | null> {
    const row = await this.prisma.appSecret.findUnique({ where: { key: TOKEN_KEY } });
    return row ? this.encryption.decrypt(row.value) : null;
  }

  private async startBot(token: string, username?: string): Promise<void> {
    // One poller per bot token: only the background (worker/all) process polls; api instances just send.
    const role = (process.env.ROLE ?? "all").trim();
    const bot = this.createBot(token, role !== "api");
    this.bot = bot;
    this.conflict = false;
    bot.on("polling_error", (err: any) => {
      const conflict = err?.response?.statusCode === 409 || /\b409\b/.test(err?.message ?? "");
      if (conflict && !this.conflict) this.logger.warn("Another program is using this Telegram bot, so its messages don't reach us");
      if (!conflict) this.logger.warn(`Telegram polling failed: ${this.reason(err)}`);
      this.conflict = conflict;
    });
    bot.on("message", () => { this.conflict = false; });
    this.setupHandlers();
    this.setupReplies(bot);
    if (this.tokenCheck) clearInterval(this.tokenCheck);
    this.tokenCheck = null;

    this.username = username ?? this.config.get<string>("TELEGRAM_BOT_USERNAME") ?? null;
    if (!this.username) {
      try {
        this.username = (await bot.getMe()).username ?? null;
      } catch (err: any) {
        this.logger.warn(`Telegram did not tell us the bot's name: ${this.reason(err)}`);
      }
    }

    // Load existing chat IDs from DB to survive server restarts
    try {
      const users = await this.prisma.user.findMany({
        where: { telegramChatId: { not: null } },
        select: { id: true, telegramChatId: true },
      });
      for (const user of users) if (user.telegramChatId) this.userChatIds.set(user.id, parseInt(user.telegramChatId));
      this.logger.log(`Telegram bot started. ${users.length} linked users.`);
    } catch (err: any) {
      this.logger.error(`Failed to load linked Telegram users: ${this.reason(err)}`);
    }
  }

  protected createBot(token: string, polling: boolean): TelegramBot {
    return new TelegramBot(token, { polling });
  }

  private async stopBot(): Promise<void> {
    const bot = this.bot;
    this.bot = null;
    this.username = null;
    if (bot?.isPolling()) await bot.stopPolling().catch(() => undefined);
  }

  /** Telegram's errors can hold the request address, and the address holds the token. */
  private reason(err: any): string {
    return String(err?.message ?? err).replace(/\d{6,12}:[A-Za-z0-9_-]{20,}/g, "[token]").slice(0, 200);
  }

  /**
   * One bot serves everyone on an install, so only its owner may set it: an admin, or the only user of a copy that
   * someone runs for themselves.
   */
  async canSetUp(userId: string): Promise<boolean> {
    if (this.config.get<string>("TELEGRAM_BOT_TOKEN")) return false;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user) return false;
    if (user.role === "admin") return true;
    return process.env.NODE_ENV !== "production" && (await this.prisma.user.count()) === 1;
  }

  /** Checks the token with Telegram, saves it encrypted and starts the bot. */
  async setToken(raw: string): Promise<{ botUsername: string }> {
    const token = raw.trim();
    const wrong = "Telegram didn’t accept that token. Copy it again from BotFather.";
    if (!TOKEN_SHAPE.test(token)) throw new BadRequestException("That doesn’t look like a bot token. It has numbers, a colon, then a long code.");
    let username: string | undefined;
    try {
      username = (await this.createBot(token, false).getMe()).username;
    } catch (err: any) {
      const code = err?.response?.statusCode;
      this.logger.warn(`Telegram refused a bot token: ${this.reason(err)}`);
      if (code === 401 || code === 404) throw new BadRequestException(wrong);
      throw new ServiceUnavailableException("We couldn’t reach Telegram. Check your connection and try again.");
    }
    if (!username) throw new BadRequestException(wrong);
    const value = this.encryption.encrypt(token);
    await this.prisma.appSecret.upsert({ where: { key: TOKEN_KEY }, create: { key: TOKEN_KEY, value }, update: { value } });
    await this.stopBot();
    await this.startBot(token, username);
    return { botUsername: username };
  }

  private setupHandlers() {
    if (!this.bot) return;

    // /start — link user to their Telegram
    this.bot.onText(/\/start(.*)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const linkToken = match?.[1]?.trim();

      // In a group, everyone would see the user's messages and could answer for them.
      if (msg.chat.type !== "private") {
        await this.bot!.sendMessage(chatId, "Open a private chat with me to connect your account.");
        return;
      }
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
          "✅ *QwikApply linked!*\n\nYou'll get a message here when an application is sent, and the questions that hold one up. Answer them right here.\n\nCommands:\n/status — Current agent status\n/stats — Today's statistics",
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

  /** One handler gets every typed answer and pressed button. Only the process that reads the bot's messages calls it. */
  onReply(handler: TelegramReplyHandler): void {
    this.replyHandler = handler;
  }

  private setupReplies(bot: TelegramBot) {
    const pass = async (chat: TelegramBot.Chat | undefined, r: Omit<TelegramReply, "userId" | "chatId">) => {
      if (!this.replyHandler || chat?.type !== "private") return;
      try {
        const userId = await this.getUserIdByChatId(chat.id);
        if (userId) await this.replyHandler({ userId, chatId: String(chat.id), ...r });
      } catch (err: any) {
        // Never the message itself: it can hold an answer or a code.
        this.logger.error(`Could not handle a Telegram reply: ${this.reason(err)}`);
      }
    };
    bot.on("message", (msg) => {
      if (!msg.text || msg.text.startsWith("/")) return;
      void pass(msg.chat, { messageId: msg.message_id, text: msg.text, ...(msg.reply_to_message ? { replyTo: msg.reply_to_message.message_id } : {}) });
    });
    bot.on("callback_query", (q) => {
      bot.answerCallbackQuery(q.id).catch(() => undefined);
      if (q.message && q.data) void pass(q.message.chat, { messageId: q.message.message_id, pressed: q.data });
    });
  }

  // ---- Public API ----

  /** Sends plain text with optional buttons, one row each unless grouped, and returns the message's id. */
  async sendWithButtons(chatId: string, text: string, rows: TelegramButton[][] = []): Promise<number> {
    if (!this.bot) throw new Error("Telegram bot is not configured");
    const sent = await this.bot.sendMessage(chatId, text, { disable_web_page_preview: true, ...this.keyboard(rows) });
    return sent.message_id;
  }

  /** Changes a message we sent. Best effort: Telegram refuses when nothing changed or the message is gone. */
  async editMessage(chatId: string, messageId: number, text: string, rows: TelegramButton[][] = []): Promise<void> {
    await this.bot
      ?.editMessageText(text, { chat_id: chatId, message_id: messageId, disable_web_page_preview: true, ...this.keyboard(rows) })
      .catch((err: any) => this.logger.debug(`Could not edit a Telegram message: ${this.reason(err)}`));
  }

  /** Sends a picture with a caption and buttons, and returns the message's id. */
  async sendPicture(chatId: string, png: Buffer, caption: string, rows: TelegramButton[][] = []): Promise<number> {
    if (!this.bot) throw new Error("Telegram bot is not configured");
    const sent = await this.bot.sendPhoto(chatId, png, { caption, ...this.keyboard(rows) }, { filename: "check.png", contentType: "image/png" });
    return sent.message_id;
  }

  /** Changes only the buttons under a message. Best effort. */
  async editButtons(chatId: string, messageId: number, rows: TelegramButton[][]): Promise<void> {
    await this.bot
      ?.editMessageReplyMarkup(this.keyboard(rows).reply_markup ?? { inline_keyboard: [] }, { chat_id: chatId, message_id: messageId })
      .catch((err: any) => this.logger.debug(`Could not edit a Telegram message: ${this.reason(err)}`));
  }

  /** Removes a message, such as a private answer the user typed. Best effort. */
  async deleteMessage(chatId: string, messageId: number): Promise<void> {
    await this.bot?.deleteMessage(chatId, messageId).catch(() => undefined);
  }

  private keyboard(rows: TelegramButton[][]): { reply_markup?: TelegramBot.InlineKeyboardMarkup } {
    if (!rows.length) return {};
    return { reply_markup: { inline_keyboard: rows.map((r) => r.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) } };
  }

  /**
   * Send a status alert (no response needed).
   */
  async sendAlert(userId: string, message: string): Promise<void> {
    if (!this.bot) return;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
    if (!user?.telegramChatId) return;
    await this.bot.sendMessage(user.telegramChatId, message, { parse_mode: "Markdown" });
  }

  async check(userId: string): Promise<{ working: boolean; message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
    if (!user?.telegramChatId) return { working: false, message: 'Telegram isn’t connected.' };
    if (!this.bot) return { working: false, message: 'This server has no working Telegram bot.' };
    try {
      await this.sendToChat(user.telegramChatId, 'This is a test from QwikApply. Messages reach you here.');
      return { working: true, message: 'We sent you a test message.' };
    } catch (err: any) {
      this.logger.warn(`Telegram check failed: ${err?.response?.statusCode ?? err?.code ?? 'error'}`);
      return { working: false, message: 'Telegram didn’t deliver our test. Unblock the bot, or connect it again.' };
    }
  }

  /** True when the bot is running and can send messages. */
  isEnabled(): boolean {
    return !!this.bot;
  }

  /**
   * Send to a known chat id (e.g. User.telegramChatId from the DB), without relying on the
   * in-memory user->chat map. Throws if the bot is disabled so callers can log the failure.
   */
  async sendToChat(chatId: string, message: string, opts: { markdown?: boolean; buttons?: TelegramButton[][] } = {}): Promise<void> {
    if (!this.bot) throw new Error("Telegram bot is not configured");
    await this.bot.sendMessage(chatId, message, { ...(opts.markdown ? { parse_mode: "Markdown" as const } : {}), ...this.keyboard(opts.buttons ?? []) });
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
    return this.username;
  }

  /** True while another program holds this bot, so linking can't finish here. */
  isUsedElsewhere(): boolean {
    return this.conflict;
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
    // Whoever connects Telegram wants its messages: the switch in Settings is there to turn them off again.
    await this.prisma.notificationSettings.upsert({ where: { userId }, create: { userId, telegram: true }, update: { telegram: true } });

    this.logger.log(`Linked user ${userId.substring(0, 8)} to a Telegram chat`);
    return true;
  }

  private async replyNotLinked(chatId: number) {
    await this.bot?.sendMessage(
      chatId,
      "Please link your account first: open the QwikApply dashboard Settings page and use the Telegram link.",
    );
  }

  private async getUserIdByChatId(chatId: number): Promise<string | null> {
    // Always read the DB so unlinks/relinks on another process (api vs worker) take effect immediately.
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
