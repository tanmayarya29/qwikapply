import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { SUBMIT_UNCONFIRMED } from '../automation/run-outcome';
import { RateLimiterService, rateSiteId } from '../browser/rate-limiter.service';
import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramButton, TelegramReply, TelegramService } from '../telegram/telegram.service';

const KIND = 'captcha';
/** Several at once would bury the chat; the rest follow a minute later. */
const AT_ONCE = 3;

const TRY_AGAIN = 'Press Try again when you have a minute: we fill in the form again and send you its new check here as a picture.';
const BY_HAND = 'Do it in your own Chrome: open the QwikApply extension and press Do the waiting checks. It fills in each form, and you do the check on the page.';
/** Another try from here would end the same way. */
const ONLY_BY_HAND = ['no_picture', 'refused'];
const MAYBE_SENT = 'We pressed Submit on this form before and saw no confirmation. Check your email first, because another try could send it twice.';
/** Set when an earlier Submit was never confirmed. A later check on the same form clears the application's own marker. */
const UNCONFIRMED = { where: { status: 'NEEDS_INPUT', details: { contains: SUBMIT_UNCONFIRMED } }, take: 1, select: { id: true } } as const;
const WHY: Record<string, string> = {
  timed_out: 'Time ran out for the check that you’re human, so the form closed.',
  expired: 'The site closed its check that you’re human before it was answered.',
  stopped: 'You left the site’s check that you’re human for later.',
  busy: 'The site asks for a check that you’re human. It came while another one was waiting for you.',
  no_picture: 'The site asks for a check that you’re human, and this one can’t be answered from a picture.',
  refused: 'The site kept asking for another check after your answers, so we stopped. It may not trust the browser we fill forms in.',
  other: 'The site asks for a check that you’re human.',
};

function inAbout(at: Date | null): string {
  const minutes = Math.max(1, Math.ceil(((at?.getTime() ?? Date.now() + 3_600_000) - Date.now()) / 60_000));
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.ceil(minutes / 60);
  return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export interface WaitingCaptcha {
  id: string;
  applicationId: string;
  label: string;
  platform: string;
  boardToken: string | null;
}

/**
 * Tells the user in their chat about each application that stopped at a CAPTCHA, and offers another try: the form is
 * opened again and its new check comes as a picture (see TelegramPicturesService). Each one is sent once.
 */
@Injectable()
export class TelegramCaptchasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly applications: ApplicationsService,
    private readonly limits: RateLimiterService,
  ) {}

  /** Sends the ones not sent yet and tidies up those that are settled. Returns how many were sent. */
  async run(userId: string, chatId: string): Promise<number> {
    const [items, rows] = await Promise.all([
      this.prisma.inboxItem.findMany({
        where: { userId, kind: KIND, status: 'open', applicationId: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, payload: true, application: { select: { timeline: UNCONFIRMED, job: { select: { title: true, url: true, company: { select: { name: true } } } } } } },
      }),
      this.prisma.telegramMessage.findMany({ where: { userId, kind: KIND } }),
    ]);
    const open = new Set(items.map((i) => i.id));
    for (const row of rows) {
      // Sent before there were pictures: said again, with the new buttons.
      if (row.state === 'resend') await this.telegram.deleteMessage(chatId, row.messageId);
      if (row.state !== 'waiting' || open.has(row.ref)) continue;
      await this.prisma.telegramMessage.update({ where: { id: row.id }, data: { state: 'closed' } });
      await this.telegram.editMessage(chatId, row.messageId, 'This one is settled. Nothing to do here.');
    }
    const sent = new Set(rows.filter((r) => r.state !== 'resend').map((r) => r.ref));
    let count = 0;
    for (const { id, payload, application } of items) {
      if (sent.has(id) || !application || !/^https:\/\//.test(application.job.url)) continue;
      if (count === AT_ONCE) break;
      const { title, url, company } = application.job;
      const why = String((payload as { why?: unknown } | null)?.why ?? '');
      const maybeSent = !!application.timeline?.length;
      const byHand = ONLY_BY_HAND.includes(why);
      const buttons: TelegramButton[][] = [[{ text: 'Open the form', url }]];
      // Another program reads this bot's messages, so a press would not reach us.
      if (!this.telegram.isUsedElsewhere()) buttons.unshift([{ text: 'Try again', data: `ca:${id}` }]);
      if (byHand) buttons.reverse();
      if (!this.telegram.isUsedElsewhere()) buttons.push([{ text: 'I sent it', data: `cs:${id}` }, { text: 'Skip this job', data: `cx:${id}` }]);
      const messageId = await this.telegram.sendWithButtons(
        chatId,
        `${title} at ${company.name}\n\n${WHY[why] ?? WHY.other} ${byHand ? BY_HAND : TRY_AGAIN}${maybeSent ? `\n\n${MAYBE_SENT}` : ''}`,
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

  /**
   * The ones another try can finish, newest first. Leaves out checks that can't be a picture, forms that may have gone
   * out already, and companies the user keeps out.
   */
  async waiting(userId: string): Promise<WaitingCaptcha[]> {
    const [items, settings] = await Promise.all([
      this.prisma.inboxItem.findMany({
        where: { userId, kind: KIND, status: 'open', application: { is: { status: AppStatus.NEEDS_INPUT, archivedAt: null, submitAttemptedAt: null } } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          payload: true,
          applicationId: true,
          application: { select: { timeline: UNCONFIRMED, job: { select: { title: true, platform: true, company: { select: { name: true, atsBoardToken: true } } } } } },
        },
      }),
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { excludeCompanies: true } }),
    ]);
    const seen = new Set<string>();
    return items.flatMap(({ id, payload, applicationId, application }) => {
      if (!applicationId || !application || seen.has(applicationId)) return [];
      seen.add(applicationId);
      const { title, platform, company } = application.job;
      if (ONLY_BY_HAND.includes(String((payload as { why?: unknown } | null)?.why ?? '')) || application.timeline?.length || isExcludedCompany(settings?.excludeCompanies, company.name)) return [];
      return [{ id, applicationId, label: `${title} at ${company.name}`, platform, boardToken: company.atsBoardToken }];
    });
  }

  /** Opens the form again. When that can't be done now, says why. */
  async again(userId: string, item: WaitingCaptcha): Promise<{ opened: true } | { opened: false; why: string }> {
    const { allowed, nextAllowedAt } = await this.limits.checkRate(userId, rateSiteId(item.platform, item.boardToken));
    if (!allowed) return { opened: false, why: `${item.label}: this company has had as many tries as we allow for now. Press Try again ${inAbout(nextAllowedAt)}.` };
    try {
      await this.applications.enqueueApply(item.applicationId, userId, { userInitiated: true });
    } catch (err) {
      if (!(err instanceof ConflictException) && !(err instanceof NotFoundException)) throw err;
      return { opened: false, why: `${item.label}: ${err.message}` };
    }
    await this.dismiss(userId, item.id);
    return { opened: true };
  }

  /** True when the pressed button was on one of these messages. */
  async pressed(r: TelegramReply): Promise<boolean> {
    const [action, id] = r.pressed!.split(':');
    if (!['cs', 'cx', 'ca'].includes(action) || !id) return false;
    const item = await this.prisma.inboxItem.findFirst({
      where: { id, userId: r.userId, kind: KIND, status: 'open' },
      select: { applicationId: true, application: { select: { job: { select: { title: true, platform: true, company: { select: { name: true, atsBoardToken: true } } } } } } },
    });
    let said = 'This one is settled. Nothing to do here.';
    if (item?.applicationId && item.application) {
      const { applicationId, application: { job } } = item;
      const label = `${job.title} at ${job.company.name}`;
      if (action === 'ca') {
        const tried = await this.again(r.userId, { id, applicationId, label, platform: job.platform, boardToken: job.company.atsBoardToken });
        if (!tried.opened) {
          // The buttons stay, so the user can press again later.
          await this.telegram.sendWithButtons(r.chatId, tried.why);
          return true;
        }
        said = `${label}\n\nOpening the form again. If it asks for a check, the picture comes here in a few minutes.`;
      } else {
        try {
          if (action === 'cs') await this.applications.updateStatus(r.userId, applicationId, AppStatus.SUBMITTED);
          else await this.skip(r.userId, applicationId);
        } catch (err) {
          if (!(err instanceof ConflictException) && !(err instanceof NotFoundException)) throw err;
          await this.telegram.sendWithButtons(r.chatId, `${label} is being worked on right now. Try again in a few minutes.`);
          return true;
        }
        await this.dismiss(r.userId, id);
        said = `${label}\n\n${action === 'cs' ? 'Marked as applied.' : 'Skipped.'}`;
      }
    }
    await this.prisma.telegramMessage.updateMany({ where: { userId: r.userId, kind: KIND, ref: id }, data: { state: 'answered' } });
    await this.telegram.editMessage(r.chatId, r.messageId, said);
    return true;
  }

  private async dismiss(userId: string, id: string): Promise<void> {
    await this.prisma.inboxItem.updateMany({ where: { id, userId, status: 'open' }, data: { status: 'dismissed', resolvedAt: new Date() } });
  }

  /** Only while it waits for the user: a run that has started again must not be cut off. */
  private async skip(userId: string, applicationId: string): Promise<void> {
    const { count } = await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT }, data: skippedUpdate('user_skipped') });
    if (!count) throw new ConflictException();
    await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'USER', details: 'You skipped this one at its CAPTCHA', automated: false } });
  }
}
