import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramButton, TelegramReply, TelegramService } from '../telegram/telegram.service';

const KIND = 'captcha';
/** Several at once would bury the chat; the rest follow a minute later. */
const AT_ONCE = 3;

/**
 * Hands each application that stopped at a CAPTCHA to the user's chat: a link to the form, and buttons for what became of
 * it. Nothing here solves or passes on the check itself. Each one is sent once.
 */
@Injectable()
export class TelegramCaptchasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly applications: ApplicationsService,
  ) {}

  /** Sends the ones not sent yet and tidies up those that are settled. Returns how many were sent. */
  async run(userId: string, chatId: string): Promise<number> {
    const [items, rows] = await Promise.all([
      this.prisma.inboxItem.findMany({
        where: { userId, kind: KIND, status: 'open', applicationId: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, application: { select: { job: { select: { title: true, url: true, company: { select: { name: true } } } } } } },
      }),
      this.prisma.telegramMessage.findMany({ where: { userId, kind: KIND } }),
    ]);
    const open = new Set(items.map((i) => i.id));
    for (const row of rows) {
      if (row.state !== 'waiting' || open.has(row.ref)) continue;
      await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { state: 'closed' } });
      await this.telegram.editMessage(chatId, row.messageId, 'This one is settled. Nothing to do here.');
    }
    const sent = new Set(rows.map((r) => r.ref));
    let count = 0;
    for (const { id, application } of items) {
      if (sent.has(id) || !application || !/^https:\/\//.test(application.job.url)) continue;
      if (count === AT_ONCE) break;
      const { title, url, company } = application.job;
      const buttons: TelegramButton[][] = [[{ text: 'Open the form', url }]];
      // Another program reads this bot's messages, so a press would not reach us.
      if (!this.telegram.isUsedElsewhere()) buttons.push([{ text: 'I sent it', data: `cs:${id}` }, { text: 'Skip this job', data: `cx:${id}` }]);
      const messageId = await this.telegram.sendWithButtons(
        chatId,
        `${title} at ${company.name}\n\nThe site asks for a check that you’re human. Open the form, fill it in, do the check and press Submit. On your computer, the QwikApply extension can fill it in for you first.`,
        buttons,
      );
      await this.prisma.telegramMessage.upsert({
        where: { userId_kind_ref: { userId, kind: KIND, ref: id } },
        create: { userId, kind: KIND, ref: id, messageId },
        update: { messageId, state: 'waiting' },
      });
      count++;
    }
    return count;
  }

  /** True when the pressed button was on one of these messages. */
  async pressed(r: TelegramReply): Promise<boolean> {
    const [action, id] = r.pressed!.split(':');
    if ((action !== 'cs' && action !== 'cx') || !id) return false;
    const item = await this.prisma.inboxItem.findFirst({
      where: { id, userId: r.userId, kind: KIND, status: 'open' },
      select: { applicationId: true, application: { select: { job: { select: { title: true, company: { select: { name: true } } } } } } },
    });
    let said = 'This one is settled. Nothing to do here.';
    if (item?.applicationId && item.application) {
      const label = `${item.application.job.title} at ${item.application.job.company.name}`;
      try {
        if (action === 'cs') await this.applications.updateStatus(r.userId, item.applicationId, AppStatus.SUBMITTED);
        else await this.skip(r.userId, item.applicationId);
        await this.prisma.inboxItem.updateMany({ where: { id, userId: r.userId, status: 'open' }, data: { status: 'dismissed', resolvedAt: new Date() } });
        said = `${label}\n\n${action === 'cs' ? 'Marked as applied.' : 'Skipped.'}`;
      } catch (err) {
        if (!(err instanceof ConflictException) && !(err instanceof NotFoundException)) throw err;
        await this.telegram.sendWithButtons(r.chatId, `${label} is being worked on right now. Try again in a few minutes.`);
        return true;
      }
    }
    await this.prisma.telegramMessage.updateMany({ where: { userId: r.userId, kind: KIND, ref: id }, data: { state: 'answered' } });
    await this.telegram.editMessage(r.chatId, r.messageId, said);
    return true;
  }

  /** Only while it waits for the user: a run that has started again must not be cut off. */
  private async skip(userId: string, applicationId: string): Promise<void> {
    const { count } = await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT }, data: skippedUpdate('user_skipped') });
    if (!count) throw new ConflictException();
    await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'USER', details: 'You skipped this one at its CAPTCHA', automated: false } });
  }
}
