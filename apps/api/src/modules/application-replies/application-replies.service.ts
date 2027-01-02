import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { GmailService, type ApplicationMail } from '../gmail/gmail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { usersWhoPaused } from '../team/agent-pauses';
import { applicationFor, replyKind, type ReplyKind } from './reply-kind';

const DAY = 86_400_000;
const FIRST_LOOK_DAYS = 30;
const SENT = ['submitted', 'applied', 'screening', 'interviewing'];

const STATUS: Record<ReplyKind, string> = { offer: 'offered', interview: 'interviewing', assessment: 'interviewing', assessment_done: 'interviewing', rejection: 'rejected', received: 'submitted' };
const SAYS: Record<ReplyKind, (company: string) => string> = {
  offer: (c) => `${c} wrote about an offer`,
  interview: (c) => `${c} wrote about an interview`,
  assessment: (c) => `${c} sent you a test to take`,
  assessment_done: (c) => `You finished the test for ${c}`,
  rejection: (c) => `${c} decided not to go on with your application`,
  received: (c) => `${c} confirmed that your application arrived`,
};

const emailLink = (id: string | null) => (id ? `https://mail.google.com/mail/#search/${encodeURIComponent(`rfc822msgid:${id.trim().replace(/^<|>$/g, '')}`)}` : '/applications');

/**
 * Reads what employers answer, in the user's own connected Gmail, and keeps each application's stage up to date. Interviews,
 * tests and offers are also told to the user at once. The text is only looked at here: it is neither stored nor sent anywhere.
 */
@Injectable()
export class ApplicationRepliesService {
  private readonly logger = new Logger(ApplicationRepliesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly gmail: GmailService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('50 * * * *')
  async readHourly(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'application-replies', 50 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date): Promise<number> {
    const mailboxes = await this.prisma.gmailConfig.findMany({ where: { status: 'active' }, select: { userId: true } });
    const paused = await usersWhoPaused(this.prisma, 'mail');
    let changed = 0;
    for (const { userId } of mailboxes) {
      if (paused.has(userId)) continue;
      try {
        // A new number looks back over the whole time once more, for what an earlier version did not know. Nothing counts twice.
        const key = `application-replies:3:${userId}`;
        const last = Number(await this.ephemeral.get(key)) || 0;
        // An hour twice rather than an email missed; each is counted once below.
        const since = new Date(Math.max(last - 2 * 3_600_000, now.getTime() - FIRST_LOOK_DAYS * DAY));
        changed += await this.readFor(userId, since);
        await this.ephemeral.set(key, String(now.getTime()), FIRST_LOOK_DAYS * 86_400);
      } catch (err: any) {
        this.logger.warn(`Could not read employers' answers for user ${userId}: ${String(err?.message ?? err).slice(0, 160)}`);
      }
    }
    return changed;
  }

  private async readFor(userId: string, since: Date): Promise<number> {
    const rows = await this.prisma.application.findMany({
      where: { userId, OR: [{ status: { in: SENT } }, { status: 'needs_input', submitAttemptedAt: { not: null } }] },
      select: { id: true, status: true, appliedAt: true, submitAttemptedAt: true, job: { select: { title: true, company: { select: { name: true } } } } },
    });
    if (!rows.length) return 0;
    const applications = rows.map((r) => ({ ...r, title: r.job.title, company: r.job.company?.name ?? '' })).filter((a) => a.company);
    const mails = (await this.gmail.applicationMail(userId, since)).sort((a, b) => a.date.getTime() - b.date.getTime());
    let changed = 0;
    const found: { mail: ApplicationMail; kind: ReplyKind; company: string; application: { id: string; status: string } | null }[] = [];
    for (const mail of mails) {
      const kind = replyKind(mail.subject, mail.text);
      if (!kind) continue;
      // An email from before an application went out cannot be about it.
      const sentBefore = applications.filter((a) => {
        const sent = a.submitAttemptedAt ?? a.appliedAt;
        return !!sent && sent.getTime() <= mail.date.getTime() + 10 * 60_000;
      });
      const about = applicationFor(mail, sentBefore);
      if (about) found.push({ mail, kind, ...about });
    }
    for (const [i, f] of found.entries()) {
      const done = f.kind === 'assessment' && found.slice(i + 1).some((g) => g.kind === 'assessment_done' && g.company === f.company);
      if (await this.record(userId, f.kind, f.company, f.application, f.mail, done)) changed++;
    }
    return changed;
  }

  private async record(userId: string, kind: ReplyKind, company: string, app: { id: string; status: string } | null, mail: ApplicationMail, done: boolean): Promise<boolean> {
    let says = SAYS[kind](company);
    // A test the user has finished since is no news.
    const good = !done && (kind === 'interview' || kind === 'assessment' || kind === 'offer');
    if (!app) {
      // Several applications there and no title: the user still hears good news, once.
      const key = `application-reply:${userId}:${mail.messageId ?? mail.date.getTime()}`;
      if (!good || (await this.ephemeral.get(key))) return false;
      await this.ephemeral.set(key, '1', FIRST_LOOK_DAYS * 86_400);
      await this.notifications.notify(userId, { kind: 'interview', title: says, body: 'You applied to several jobs there, so set the stage yourself.', link: emailLink(mail.messageId), urgent: true });
      return true;
    }
    const seen = await this.prisma.applicationTimeline.findFirst({ where: { applicationId: app.id, metadata: { path: ['emailId'], equals: mail.messageId ?? mail.date.toISOString() } }, select: { id: true } });
    if (seen) return false;
    if (kind === 'assessment' && (await this.prisma.applicationTimeline.findFirst({ where: { applicationId: app.id, metadata: { path: ['reply'], equals: 'assessment' } }, select: { id: true } }))) says = `${company} reminded you of its test`;
    const status = STATUS[kind];
    // A receipt only settles what was not certain yet, and a later stage is never taken back by an interview email.
    if (kind === 'received' && app.status !== 'needs_input') return false;
    const { count } = await this.prisma.application.updateMany({
      where: { id: app.id, userId, status: { in: kind === 'received' ? ['needs_input'] : [...SENT, 'needs_input'] } },
      data: { status, lastError: null, nextRetryAt: null, ...(app.status === 'needs_input' ? { stateMachineState: 'submitted', appliedAt: mail.date } : {}) },
    });
    if (!count) return false;
    app.status = status;
    await this.prisma.applicationTimeline.create({ data: { applicationId: app.id, status: status.toUpperCase(), details: `${says}, by email.`, automated: true, metadata: { emailId: mail.messageId ?? mail.date.toISOString(), reply: kind } } });
    await this.prisma.inboxItem.updateMany({ where: { applicationId: app.id, status: 'open' }, data: { status: 'dismissed', resolvedAt: new Date() } });
    if (good) await this.notifications.notify(userId, { kind: 'interview', title: says, applicationId: app.id, link: emailLink(mail.messageId), urgent: true });
    return true;
  }
}
