import { Injectable } from '@nestjs/common';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { isQuietHour, localHour } from '../notifications/quiet-hours';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramButton, TelegramReply, TelegramService } from '../telegram/telegram.service';

const TTL_SECONDS = 15 * 60;
const liveKey = (userId: string) => `captcha-live:${userId}`;
const answerKey = (applicationId: string) => `captcha-answer:${applicationId}`;

export interface PictureAsk {
  applicationId: string;
  /** The job, as the user knows it. */
  label: string;
  /** What the site asks for, in its own words. */
  prompt: string;
  kind: 'squares' | 'points' | 'drags' | 'text';
  columns: number;
  count: number;
  picked: number[];
  until: Date;
  /** Said first, such as that the last answer was not accepted. */
  note?: string;
}

export type PictureAnswer = { do: 'answer'; squares?: number[]; text?: string } | { do: 'another' } | { do: 'stop' };

interface Live extends Omit<PictureAsk, 'until' | 'note'> {
  round: number;
  messageId: number;
}

const HOW: Record<PictureAsk['kind'], string> = {
  squares: 'Press the numbers of the squares that fit, then Done.',
  points: 'Press the numbers of the squares to click, in order, then Done.',
  drags: 'Press the square to drag from, then the square to drop it on. Do that for each one, then press Done.',
  text: 'Reply with what the picture says.',
};

/**
 * Shows the user a site's human check as a picture while its form stays open, and takes their answer. The answer is
 * always the user's: nothing reads the picture. One check at a time for each user.
 */
@Injectable()
export class TelegramPicturesService {
  /** Presses follow each other fast, and each one builds on the last. */
  private queue = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** The user's chat and time zone, or null when they can't be asked now. */
  async chatOf(userId: string, now = new Date()): Promise<{ chatId: string; timezone: string } | null> {
    if (!this.telegram.isEnabled() || this.telegram.isUsedElsewhere()) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramChatId: true, notificationSettings: { select: { telegram: true, quietStart: true, quietEnd: true } }, autopilotSettings: { select: { timezone: true } } },
    });
    const settings = user?.notificationSettings;
    if (!user?.telegramChatId || !settings?.telegram) return null;
    const timezone = user.autopilotSettings?.timezone || 'UTC';
    if (isQuietHour(localHour(now, timezone), settings.quietStart ?? null, settings.quietEnd ?? null)) return null;
    return { chatId: user.telegramChatId, timezone };
  }

  /** Sends the picture, in place of the one before it. */
  async show(userId: string, chat: { chatId: string; timezone: string }, png: Buffer, ask: PictureAsk): Promise<void> {
    const before = await this.live(userId);
    await this.ephemeral.del(answerKey(ask.applicationId));
    const { until, note, ...rest } = ask;
    const round = (before?.applicationId === ask.applicationId ? before.round : 0) + 1;
    const live: Live = { ...rest, round, messageId: 0 };
    const at = until.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: chat.timezone });
    const caption = [note, ask.label, ask.prompt && `The site asks: ${ask.prompt}`, HOW[ask.kind], `Answer by ${at}. After that the form closes, and you can try again.`].filter(Boolean).join('\n\n');
    live.messageId = await this.telegram.sendPicture(chat.chatId, png, caption.slice(0, 1000), this.buttons(live));
    await this.ephemeral.set(liveKey(userId), JSON.stringify(live), TTL_SECONDS);
    if (before) await this.telegram.deleteMessage(chat.chatId, before.messageId);
  }

  /** True while a picture waits for the user. */
  async asking(userId: string): Promise<boolean> {
    return !!(await this.live(userId));
  }

  /** What the user answered, once. */
  async take(applicationId: string): Promise<PictureAnswer | null> {
    const raw = await this.ephemeral.consume(answerKey(applicationId));
    return raw ? (JSON.parse(raw) as PictureAnswer) : null;
  }

  /** The form no longer waits, so the picture goes. */
  async close(userId: string, chatId: string, said?: string): Promise<void> {
    const live = await this.live(userId);
    await this.ephemeral.del(liveKey(userId));
    if (!live) return;
    await this.ephemeral.del(answerKey(live.applicationId));
    await this.telegram.deleteMessage(chatId, live.messageId);
    if (said) await this.telegram.sendWithButtons(chatId, said);
  }

  private async live(userId: string): Promise<Live | null> {
    const raw = await this.ephemeral.get(liveKey(userId));
    return raw ? (JSON.parse(raw) as Live) : null;
  }

  private buttons(live: Live): TelegramButton[][] {
    const rows: TelegramButton[][] = [];
    const mark = (i: number) => {
      const at = live.picked.indexOf(i);
      if (at < 0) return `${i + 1}`;
      return `${live.kind === 'drags' ? (at % 2 ? '🔴' : '🟢') : '✅'}${i + 1}`;
    };
    for (let i = 0; i < live.count; i += live.columns) {
      rows.push(Array.from({ length: Math.min(live.columns, live.count - i) }, (_, k) => ({ text: mark(i + k), data: `ct:${live.round}:${i + k}` })));
    }
    if (live.kind !== 'text') rows.push([{ text: live.picked.length ? 'Done' : live.kind === 'squares' ? 'None of them' : 'Skip this picture', data: `cd:${live.round}` }]);
    rows.push([{ text: 'Another picture', data: `cr:${live.round}` }, { text: 'Not now', data: `cq:${live.round}` }]);
    return rows;
  }

  /** True when the pressed button was under one of these pictures. */
  pressed(r: TelegramReply): Promise<boolean> {
    if (!/^c[tdrq]:\d+(?::\d+)?$/.test(r.pressed ?? '')) return Promise.resolve(false);
    const run = (this.queue.get(r.userId) ?? Promise.resolve()).catch(() => undefined).then(() => this.press(r));
    this.queue.set(r.userId, run);
    void run.catch(() => undefined).then(() => { if (this.queue.get(r.userId) === run) this.queue.delete(r.userId); });
    return run;
  }

  private async press(r: TelegramReply): Promise<true> {
    const [action, round, square] = r.pressed!.split(':');
    const live = await this.live(r.userId);
    if (!live || live.messageId !== r.messageId || live.round !== Number(round)) {
      await this.telegram.deleteMessage(r.chatId, r.messageId);
      return true;
    }
    if (action === 'ct') {
      const i = Number(square);
      if (i >= live.count) return true;
      live.picked = live.picked.includes(i) ? live.picked.filter((x) => x !== i) : [...live.picked, i];
      await this.ephemeral.set(liveKey(r.userId), JSON.stringify(live), TTL_SECONDS);
      await this.telegram.editButtons(r.chatId, r.messageId, this.buttons(live));
      return true;
    }
    await this.answer(live, action === 'cd' ? { do: 'answer', squares: live.picked } : action === 'cr' ? { do: 'another' } : { do: 'stop' });
    await this.telegram.editButtons(r.chatId, r.messageId, []);
    return true;
  }

  /** True when the typed text answers the check on screen. */
  async receive(r: TelegramReply): Promise<boolean> {
    const live = await this.live(r.userId);
    if (live?.kind !== 'text' || (r.replyTo && r.replyTo !== live.messageId)) return false;
    const text = (r.text ?? '').trim();
    if (!text || text.length > 40) return false;
    await this.answer(live, { do: 'answer', text });
    await this.telegram.editButtons(r.chatId, live.messageId, []);
    return true;
  }

  private answer(live: Live, a: PictureAnswer): Promise<void> {
    return this.ephemeral.set(answerKey(live.applicationId), JSON.stringify(a), TTL_SECONDS);
  }
}
