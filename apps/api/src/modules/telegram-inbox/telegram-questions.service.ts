import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import type { InboxQuestionGroupDto } from '../inbox/dto/inbox-response.dto';
import { joinChoices } from '../../common/form-rules/multi-choice';
import { InboxService } from '../inbox/inbox.service';
import { isQuietHour, localHour } from '../notifications/quiet-hours';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramReply, TelegramService } from '../telegram/telegram.service';
import { chosenIn, choicesOf, matchTyped, MOST_BUTTONS, questionMessage } from './question-message';
import { TelegramCaptchaRoundService } from './telegram-captcha-round.service';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramPicturesService } from './telegram-pictures.service';
import { TelegramCodesService } from './telegram-codes.service';

const KIND = 'question';
const typedKey = (userId: string, id: string) => `telegram-typed:${userId}:${id}`;

/**
 * Asks the questions that hold applications up in the user's Telegram chat, one at a time, the most asked first. An answer
 * there is the same as one in the Inbox. The daily summary is about news, so it doesn't hold these back. A question is sent once; a skipped one stays in the Inbox.
 */
@Injectable()
export class TelegramQuestionsService implements OnModuleInit {
  private readonly logger = new Logger(TelegramQuestionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly telegram: TelegramService,
    private readonly codes: TelegramCodesService,
    private readonly captchas: TelegramCaptchasService,
    private readonly round: TelegramCaptchaRoundService,
    private readonly pictures: TelegramPicturesService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  onModuleInit() {
    this.telegram.onReply((r) => this.receive(r));
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (!this.telegram.isEnabled()) return;
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'telegram-questions', 50, () => this.run(new Date()));
  }

  async run(now: Date): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: { telegramChatId: { not: null }, notificationSettings: { telegram: true } },
      select: { id: true, telegramChatId: true, notificationSettings: { select: { quietStart: true, quietEnd: true } }, autopilotSettings: { select: { timezone: true } } },
    });
    let sent = 0;
    for (const u of users) {
      if (isQuietHour(localHour(now, u.autopilotSettings?.timezone || 'UTC'), u.notificationSettings?.quietStart ?? null, u.notificationSettings?.quietEnd ?? null)) continue;
      try {
        const checks = await this.captchas.run(u.id, u.telegramChatId!);
        sent += checks;
        // After the last of them, so that it ends up below.
        if (!checks && (await this.round.offer(u.id, u.telegramChatId!, now))) sent++;
        if (!this.telegram.isUsedElsewhere() && (await this.next(u.id, u.telegramChatId!))) sent++;
      } catch (err: any) {
        this.logger.warn(`Could not send a question or a check on Telegram: ${err?.response?.statusCode ?? err?.code ?? 'error'}`);
      }
    }
    return sent;
  }

  /** Files can't be sent here, and an employer's terms are read in full, with their links, in the Inbox. */
  private async open(userId: string): Promise<InboxQuestionGroupDto[]> {
    return (await this.inbox.questions(userId)).filter((g) => g.question.required && g.question.fieldType !== 'file' && !g.question.terms);
  }

  /** Sends the next question when none is waiting. */
  private async next(userId: string, chatId: string): Promise<boolean> {
    const [groups, rows] = await Promise.all([this.open(userId), this.prisma.telegramMessage.findMany({ where: { userId, kind: KIND } })]);
    const openIds = new Set(groups.map((g) => g.id));
    let waiting = false;
    for (const row of rows) {
      if (row.state !== 'waiting') continue;
      if (openIds.has(row.ref)) {
        waiting = true;
        continue;
      }
      await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { state: 'closed' } });
      await this.telegram.editMessage(chatId, row.messageId, 'This question is settled. Nothing to do here.');
    }
    if (waiting) return false;
    const skipped = new Set(rows.filter((r) => r.state === 'skipped').map((r) => r.ref));
    const left = groups.filter((g) => !skipped.has(g.id));
    if (!left.length) return false;
    const [g] = left;
    // One sender at a time: an answer and the minute's tick can both get here.
    if (!(await this.ephemeral.acquireLock(`telegram-ask:${userId}:${g.id}`, 30))) return false;
    const { text, buttons } = questionMessage(g, left.length);
    const messageId = await this.telegram.sendWithButtons(chatId, text, buttons);
    await this.prisma.telegramMessage.upsert({
      where: { userId_kind_ref: { userId, kind: KIND, ref: g.id } },
      create: { userId, kind: KIND, ref: g.id, messageId },
      update: { messageId, state: 'waiting' },
    });
    return true;
  }

  async receive(r: TelegramReply): Promise<void> {
    if (r.pressed) return this.pressed(r);
    if (await this.codes.receive(r)) return;
    if (await this.pictures.receive(r)) return;
    const rows = await this.prisma.telegramMessage.findMany({ where: { userId: r.userId, kind: KIND, state: { in: ['waiting', 'skipped'] } }, orderBy: { updatedAt: 'desc' } });
    const row = r.replyTo ? rows.find((x) => x.messageId === r.replyTo) : rows.find((x) => x.state === 'waiting');
    if (!row) {
      await this.telegram.sendWithButtons(r.chatId, 'No question is waiting for an answer right now. We’ll message you when one is.');
      return;
    }
    const g = (await this.open(r.userId)).find((x) => x.id === row.ref);
    if (!g) return this.settled(r, row.messageId);
    const choices = choicesOf(g.question);
    if (!choices) {
      const typed = r.text!.trim();
      if (r.replyTo) return this.save(r, g, typed, row.messageId);
      // "ok" typed in passing must not reach an employer: only a real reply counts without asking.
      await this.ephemeral.set(typedKey(r.userId, g.id), JSON.stringify({ typed, messageId: r.messageId }), 24 * 3600);
      await this.telegram.sendWithButtons(r.chatId, `Use your message as the answer to this?\n\n${g.question.label.slice(0, 500)}`, [
        [{ text: 'Yes, use it', data: `a:${g.id}` }],
        [{ text: 'No, I’ll type it again', data: `n:${g.id}` }],
      ]);
      return;
    }
    if (g.question.multiple) {
      const typed = r.text!.split(/[,\n]/).map((t) => t.trim()).filter(Boolean).map((t) => matchTyped(t, choices));
      if (typed.length && typed.every((h) => h.length === 1)) return this.save(r, g, joinChoices([...new Set(typed.map(([i]) => choices[i]))]), row.messageId);
      await this.telegram.sendWithButtons(r.chatId, 'We couldn’t match all of that to the form’s choices. Type them as the form has them, with a comma between them.');
      return;
    }
    const hits = matchTyped(r.text!, choices);
    if (hits.length === 1) return this.save(r, g, choices[hits[0]], row.messageId);
    if (!hits.length || hits.length > MOST_BUTTONS) {
      await this.telegram.sendWithButtons(r.chatId, hits.length ? 'That fits too many choices. Type a bit more of it.' : 'That isn’t one of the form’s choices. Try another word.');
      return;
    }
    const { text, buttons } = questionMessage(g, 1, hits);
    await this.telegram.editMessage(r.chatId, row.messageId, 'Pick one below.');
    const messageId = await this.telegram.sendWithButtons(r.chatId, text, buttons);
    await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { messageId, state: 'waiting' } });
  }

  private async pressed(r: TelegramReply): Promise<void> {
    if ((await this.pictures.pressed(r)) || (await this.captchas.pressed(r)) || (await this.round.pressed(r))) return;
    const [action, id, index] = r.pressed!.split(':');
    if (!['q', 's', 'a', 'n', 'd', 'm', 'k'].includes(action) || !id) return;
    if (action === 'n') {
      await this.ephemeral.del(typedKey(r.userId, id));
      return this.telegram.editMessage(r.chatId, r.messageId, 'OK, not used. Send your answer as a message.');
    }
    const g = (await this.open(r.userId)).find((x) => x.id === id);
    if (!g) return this.settled(r, r.messageId);
    if (action === 'd') return g.question.draft ? this.save(r, g, g.question.draft, r.messageId) : undefined;
    if (action === 'm' || action === 'k') {
      const choices = choicesOf(g.question) ?? [];
      const mask = parseInt(index, 36) || 0;
      const chosen = chosenIn(mask, choices);
      if (action === 'k') return chosen.length ? this.save(r, g, joinChoices(chosen.map((i) => choices[i])), r.messageId) : undefined;
      if (g.question.max && chosen.length > g.question.max) return; // the form takes no more
      const { text, buttons } = questionMessage(g, 1, undefined, mask);
      return this.telegram.editMessage(r.chatId, r.messageId, text, buttons);
    }
    if (action === 'a') {
      const kept = await this.ephemeral.consume(typedKey(r.userId, id));
      if (!kept) return this.telegram.editMessage(r.chatId, r.messageId, 'That message is too old to use. Send your answer again.');
      const { typed, messageId } = JSON.parse(kept) as { typed: string; messageId: number };
      const row = await this.prisma.telegramMessage.findUnique({ where: { userId_kind_ref: { userId: r.userId, kind: KIND, ref: id } } });
      if (row && row.messageId !== r.messageId) await this.telegram.deleteMessage(r.chatId, r.messageId);
      return this.save({ ...r, messageId, text: typed }, g, typed, row?.messageId ?? r.messageId);
    }
    if (action === 's') {
      await this.mark(r.userId, id, r.messageId, 'skipped');
      await this.telegram.editMessage(r.chatId, r.messageId, `Skipped. It stays in your Inbox, or reply to this message to answer it.\n\n${g.question.label.slice(0, 500)}`);
      await this.next(r.userId, r.chatId);
      return;
    }
    const choice = choicesOf(g.question)?.[Number(index)];
    if (choice !== undefined) await this.save(r, g, choice, r.messageId);
  }

  private async save(r: TelegramReply, g: InboxQuestionGroupDto, answer: string, questionMessageId: number): Promise<void> {
    let freed: number;
    try {
      freed = (await this.inbox.answerQuestions(r.userId, { [g.id]: answer })).resolvedApplicationIds.length;
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      const why = (err.getResponse() as { message?: unknown })?.message;
      await this.telegram.sendWithButtons(r.chatId, typeof why === 'string' && why.length < 400 ? why : 'We couldn’t save that answer. Try again, or answer it in your Inbox.');
      return;
    }
    await this.mark(r.userId, g.id, questionMessageId, 'answered');
    const go = freed ? ` ${freed} application${freed === 1 ? '' : 's'} can go on.` : '';
    // A private answer is kept encrypted in the app, so it doesn't stay in the chat either.
    if (g.question.personal && r.text) await this.telegram.deleteMessage(r.chatId, r.messageId);
    const said = g.question.personal ? 'Saved privately.' : `You answered: ${answer.slice(0, 500)}`;
    await this.telegram.editMessage(r.chatId, questionMessageId, `${g.question.label.slice(0, 500)}\n\n${said}${go}`);
    await this.next(r.userId, r.chatId);
  }

  private async settled(r: TelegramReply, messageId: number): Promise<void> {
    await this.telegram.editMessage(r.chatId, messageId, 'This question is settled. Nothing to do here.');
    await this.prisma.telegramMessage.updateMany({ where: { userId: r.userId, kind: KIND, messageId }, data: { state: 'closed' } });
    await this.next(r.userId, r.chatId);
  }

  private async mark(userId: string, ref: string, messageId: number, state: string) {
    await this.prisma.telegramMessage.upsert({
      where: { userId_kind_ref: { userId, kind: KIND, ref } },
      create: { userId, kind: KIND, ref, messageId, state },
      update: { state },
    });
  }
}
