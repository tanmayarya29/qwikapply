import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { AppStatus } from '../applications/statuses';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramButton, TelegramReply, TelegramService } from '../telegram/telegram.service';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramPicturesService } from './telegram-pictures.service';

const KIND = 'captcha_round';
const REF = 'all';
/** Below this, the button on the job's own message does. */
const WORTH_A_ROUND = 2;
const OFFER_AGAIN_MS = 24 * 3_600_000;
const STATE_SECONDS = 12 * 3600;
/** A form that has not finished by then no longer holds up the others. */
const FORM_MS = 25 * 60_000;
const stateKey = (userId: string) => `captcha-round:${userId}`;

interface Round {
  current: { applicationId: string; label: string; since: number } | null;
  /** Applications this round has had its turn with. */
  tried: string[];
  sent: number;
}

const START: TelegramButton[][] = [[{ text: 'Start', data: 'cg:start' }]];
const STOP: TelegramButton[][] = [[{ text: 'Stop after this one', data: 'cg:stop' }]];
const jobs = (n: number) => `${n} ${n === 1 ? 'application' : 'applications'}`;

/**
 * One button for every application that waits at a CAPTCHA: the forms are opened one after another, and each check
 * comes to the user as a picture, which only they answer. It stops by itself once a picture goes unanswered.
 */
@Injectable()
export class TelegramCaptchaRoundService {
  private readonly logger = new Logger(TelegramCaptchaRoundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly captchas: TelegramCaptchasService,
    private readonly pictures: TelegramPicturesService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** Offers a round when several wait, and again a day later, so that the button doesn't get lost in the chat. */
  async offer(userId: string, chatId: string, now = new Date()): Promise<boolean> {
    if (this.telegram.isUsedElsewhere()) return false;
    const row = await this.row(userId);
    if (row?.state === 'running') return false;
    if (row?.state === 'waiting' && now.getTime() - row.updatedAt.getTime() < OFFER_AGAIN_MS) return false;
    const waiting = (await this.captchas.waiting(userId)).length;
    if (waiting < WORTH_A_ROUND) return false;
    await this.post(userId, chatId, this.offerText(waiting), START, 'waiting');
    return true;
  }

  /** True when the pressed button was on this message. */
  async pressed(r: TelegramReply): Promise<boolean> {
    const [action, what] = r.pressed!.split(':');
    if (action !== 'cg') return false;
    const running = (await this.row(r.userId))?.state === 'running';
    if (what === 'stop') {
      if (running) await this.end(r.userId, r.chatId, 'Stopped. If a form is open now, it still finishes.');
      return true;
    }
    if (what !== 'start' || running) return true;
    if (!(await this.pictures.chatOf(r.userId))) {
      await this.telegram.sendWithButtons(r.chatId, 'We don’t send checks in your quiet hours. Press Start when they’re over.');
      return true;
    }
    await this.save(r.userId, { current: null, tried: [], sent: 0 });
    await this.mark(r.userId, r.messageId, 'running');
    await this.telegram.editMessage(r.chatId, r.messageId, 'Opening the first form. The picture comes here in a few minutes.', STOP);
    await this.advance(r.userId, r.chatId);
    return true;
  }

  @Cron(CronExpression.EVERY_10_SECONDS)
  async tick(): Promise<void> {
    if (!this.telegram.isEnabled()) return;
    const rows = await this.prisma.telegramMessage.findMany({ where: { kind: KIND, state: 'running' } });
    for (const { userId } of rows) {
      try {
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
        if (user?.telegramChatId) await this.advance(userId, user.telegramChatId);
      } catch (err: any) {
        this.logger.warn(`Could not go on with the waiting checks: ${err?.response?.statusCode ?? err?.code ?? 'error'}`);
      }
    }
  }

  /** Opens the next form once the one before it is finished. */
  async advance(userId: string, chatId: string): Promise<void> {
    const lock = `captcha-round-step:${userId}`;
    if (!(await this.ephemeral.acquireLock(lock, 60))) return;
    try {
      await this.step(userId, chatId);
    } finally {
      await this.ephemeral.releaseLock(lock);
    }
  }

  private async step(userId: string, chatId: string): Promise<void> {
    if ((await this.row(userId))?.state !== 'running') return;
    const raw = await this.ephemeral.get(stateKey(userId));
    if (!raw) return this.end(userId, chatId, 'Stopped.');
    const round = JSON.parse(raw) as Round;
    if (round.current) {
      const { applicationId, since } = round.current;
      const app = await this.prisma.application.findUnique({
        where: { id: applicationId },
        select: { status: true, inboxItems: { where: { kind: 'captcha', status: 'open' }, orderBy: { createdAt: 'desc' }, take: 1, select: { payload: true } } },
      });
      const going = app?.status === AppStatus.QUEUED || app?.status === AppStatus.APPLYING;
      if (going && Date.now() - since < FORM_MS) return;
      if (app?.status === AppStatus.SUBMITTED) round.sent++;
      round.current = null;
      await this.save(userId, round);
      const why = (app?.inboxItems[0]?.payload as { why?: unknown } | null | undefined)?.why;
      if (!going && why === 'timed_out') return this.end(userId, chatId, 'Stopped, because the last check wasn’t answered in time.');
    }
    if (!(await this.pictures.chatOf(userId))) return this.end(userId, chatId, 'Stopped for your quiet hours.');
    // Autopilot can reach a check of its own meanwhile. Only one can be asked about at a time.
    if (await this.pictures.asking(userId)) return;
    const left = (await this.captchas.waiting(userId)).filter((i) => !round.tried.includes(i.applicationId));
    for (const [n, item] of left.entries()) {
      round.tried.push(item.applicationId);
      const { opened } = await this.captchas.again(userId, item);
      if (!opened) continue;
      round.current = { applicationId: item.applicationId, label: item.label, since: Date.now() };
      await this.save(userId, round);
      const row = await this.row(userId);
      const more = left.length - n - 1;
      if (row) await this.telegram.editMessage(chatId, row.messageId, `Now: ${item.label}\n\nIf it asks for a check, the picture comes here in a few minutes.\n\nSent so far: ${round.sent}. After this one: ${more}.`, STOP);
      return;
    }
    await this.end(userId, chatId, 'That’s all for now.');
  }

  private async end(userId: string, chatId: string, why: string): Promise<void> {
    const raw = await this.ephemeral.get(stateKey(userId));
    const sent = raw ? (JSON.parse(raw) as Round).sent : 0;
    await this.ephemeral.del(stateKey(userId));
    const waiting = (await this.captchas.waiting(userId)).length;
    const text = [why, `${jobs(sent)} sent in this round.`, waiting ? `${jobs(waiting)} still ${waiting === 1 ? 'waits' : 'wait'} for a check. Press Start when you have time.` : 'None is waiting for a check.'].join('\n\n');
    await this.post(userId, chatId, text, waiting ? START : [], waiting ? 'waiting' : 'closed');
  }

  private offerText(n: number): string {
    return `${jobs(n)} wait only for a check that you’re human.\n\nPress Start when you have some time. We open the forms one after another and send you each check here as a picture. You have about two minutes to answer each one. If you leave one unanswered, we stop.\n\nAt your computer, your own Chrome works better: open the QwikApply extension and press Do the waiting checks.`;
  }

  /** A new message, so that the user notices it, in place of the one before. */
  private async post(userId: string, chatId: string, text: string, buttons: TelegramButton[][], state: string): Promise<void> {
    const before = await this.row(userId);
    const messageId = await this.telegram.sendWithButtons(chatId, text, buttons);
    await this.mark(userId, messageId, state);
    if (before && before.messageId !== messageId) await this.telegram.deleteMessage(chatId, before.messageId);
  }

  private row(userId: string) {
    return this.prisma.telegramMessage.findUnique({ where: { userId_kind_ref: { userId, kind: KIND, ref: REF } } });
  }

  private save(userId: string, round: Round): Promise<void> {
    return this.ephemeral.set(stateKey(userId), JSON.stringify(round), STATE_SECONDS);
  }

  private async mark(userId: string, messageId: number, state: string): Promise<void> {
    await this.prisma.telegramMessage.upsert({
      where: { userId_kind_ref: { userId, kind: KIND, ref: REF } },
      create: { userId, kind: KIND, ref: REF, messageId, state },
      update: { messageId, state },
    });
  }
}
