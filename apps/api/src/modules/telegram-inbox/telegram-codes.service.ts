import { Injectable } from '@nestjs/common';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramReply, TelegramService } from '../telegram/telegram.service';

const TTL_SECONDS = 10 * 60;
const codeKey = (applicationId: string) => `telegram-code:${applicationId}`;
/** One-time codes are short, and letters come without spaces. */
export const CODE_SHAPE = /^[A-Za-z0-9]{4,10}$/;

/** Asks the user for a one-time code while an application form waits for it. The code is kept for minutes and never logged. */
@Injectable()
export class TelegramCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** False when this user can't be asked on Telegram. */
  async ask(userId: string, applicationId: string, label: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
    if (!user?.telegramChatId || !this.telegram.isEnabled() || this.telegram.isUsedElsewhere()) return false;
    const messageId = await this.telegram.sendWithButtons(
      user.telegramChatId,
      `${label}\n\nThe site emailed you a code and we can’t see it in your Gmail. Reply with the code in the next few minutes and we’ll enter it on that form.`,
    );
    const where = { userId_kind_ref: { userId, kind: 'code', ref: applicationId } };
    await this.prisma.telegramMessage.upsert({ where, create: { userId, kind: 'code', ref: applicationId, messageId }, update: { messageId, state: 'waiting' } });
    return true;
  }

  /** The code the user sent, once. */
  take(applicationId: string): Promise<string | null> {
    return this.ephemeral.consume(codeKey(applicationId));
  }

  /** The form stopped waiting: a code sent now would go nowhere. */
  async close(userId: string, applicationId: string, note: string): Promise<void> {
    await this.ephemeral.del(codeKey(applicationId));
    const row = await this.prisma.telegramMessage.findUnique({ where: { userId_kind_ref: { userId, kind: 'code', ref: applicationId } } });
    if (!row || row.state === 'closed') return;
    await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { state: 'closed' } });
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
    if (user?.telegramChatId) await this.telegram.editMessage(user.telegramChatId, row.messageId, note);
  }

  /** True when the typed text was the code a form is waiting for. */
  async receive(r: TelegramReply): Promise<boolean> {
    const waiting = await this.prisma.telegramMessage.findMany({ where: { userId: r.userId, kind: 'code', state: 'waiting' }, orderBy: { updatedAt: 'desc' } });
    if (!waiting.length) return false;
    const text = (r.text ?? '').trim();
    const code = text.replace(/[\s-]/g, '');
    const row = r.replyTo ? waiting.find((w) => w.messageId === r.replyTo) : CODE_SHAPE.test(text) && /\d|[a-z][A-Z]/.test(text) ? waiting[0] : undefined;
    if (!row) return false;
    if (!r.replyTo && waiting.length > 1) {
      await this.telegram.sendWithButtons(r.chatId, 'Two forms are waiting for a code. Use Reply on the message of the one this code is for.');
      return true;
    }
    if (!CODE_SHAPE.test(code)) {
      await this.telegram.sendWithButtons(r.chatId, 'That doesn’t look like a code. Reply with only the letters and numbers from the email.');
      return true;
    }
    await this.ephemeral.set(codeKey(row.ref), code, TTL_SECONDS);
    await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { state: 'answered' } });
    await this.telegram.deleteMessage(r.chatId, r.messageId);
    await this.telegram.editMessage(r.chatId, row.messageId, 'Got the code. We’re entering it now.');
    return true;
  }
}
