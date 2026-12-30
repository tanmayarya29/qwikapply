import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { KEPT_FROM_LINKEDIN } from '../applications/statuses';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { POST_PLATFORM } from '../../common/manual-apply';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { GmailService } from '../gmail/gmail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { publishedAddresses } from './addresses';
import { RecruiterEmailsService } from './recruiter-emails.service';
import { DAY, isPersonalAddress, isStrictPlace, isWorkingTime } from './rules';

/** Time to read an email and stop it before it goes out. */
export const HOLD_MINUTES = 30;
/** Jobs not applied to yet need a clear match. */
const MIN_SCORE = 70;
const APPLIED = ['submitted', 'applied'];
const NOT_APPLIED = ['matched', 'needs_input'];

/**
 * For users who turned automatic emails on: writes to the hiring address a posting gives out, asking for a referral, or to
 * the one on the company's own site, asking about the role.
 * One email per job, within the daily limit, in working hours, and never about a job whose email the user deleted.
 */
@Injectable()
export class RecruiterEmailAutopilot {
  private readonly logger = new Logger(RecruiterEmailAutopilot.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly gmail: GmailService,
    private readonly emails: RecruiterEmailsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('10,40 * * * *')
  async queueDue(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'recruiter-emails-auto', 20 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date): Promise<number> {
    const on = await this.prisma.recruiterEmailSettings.findMany({ where: { enabled: true, autoSend: true }, select: { userId: true, dailyCap: true } });
    const paused = await usersWhoPaused(this.prisma, 'referrals');
    let queued = 0;
    for (const { userId, dailyCap } of on) {
      if (paused.has(userId)) continue;
      try {
        queued += await this.queueFor(userId, dailyCap, now);
      } catch (err: any) {
        this.logger.error(`Automatic emails failed for user ${userId}: ${String(err?.message ?? err).slice(0, 160)}`);
      }
    }
    return queued;
  }

  private async queueFor(userId: string, dailyCap: number, now: Date): Promise<number> {
    const autopilot = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { timezone: true, paused: true, excludeCompanies: true } });
    if (autopilot?.paused || !isWorkingTime(now, autopilot?.timezone || 'UTC')) return 0;
    if (!(await this.gmail.sender(userId)).canSend) return 0;
    const [sentToday, waiting] = await Promise.all([
      this.prisma.recruiterEmailSend.count({ where: { recruiterEmail: { userId }, createdAt: { gt: new Date(now.getTime() - DAY) } } }),
      this.prisma.recruiterEmail.count({ where: { userId, status: 'approved' } }),
    ]);
    let left = dailyCap - sentToday - waiting;
    if (left <= 0) return 0;

    const apps = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        recruiterEmailSkippedAt: null,
        recruiterEmails: { none: {} },
        job: { isActive: true, OR: [{ description: { contains: '@' } }, { company: { hiringEmail: { not: null } } }] },
        OR: [{ status: { in: APPLIED } }, { status: { in: NOT_APPLIED }, matchSource: 'ai', matchScore: { gte: MIN_SCORE } }, KEPT_FROM_LINKEDIN],
      },
      orderBy: [{ appliedAt: { sort: 'desc', nulls: 'last' } }, { matchScore: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      select: { id: true, job: { select: { description: true, location: true, platform: true, company: { select: { name: true, hiringEmail: true } } } } },
    });
    const sendAt = new Date(now.getTime() + HOLD_MINUTES * 60_000);
    const queued: string[] = [];
    for (const app of apps) {
      if (left <= 0) break;
      const company = app.job.company.name;
      if (isExcludedCompany(autopilot?.excludeCompanies, company)) continue;
      const mayUse = (email: string) => !isPersonalAddress(email) && !isStrictPlace(`${app.job.location ?? ''} ${app.job.description ?? ''}`, email);
      const inPosting = publishedAddresses(app.job.description).find((a) => mayUse(a.email))?.email;
      const onSite = app.job.company.hiringEmail;
      const to = inPosting ?? (onSite && mayUse(onSite) ? onSite : undefined);
      if (!to || isExcludedCompany(autopilot?.excludeCompanies, company, to) || !(await this.mayWriteTo(userId, to))) continue;
      try {
        const draft = await this.emails.create(userId, app.id, to, app.job.platform === POST_PLATFORM || !inPosting ? 'interest' : 'referral');
        await this.emails.release(userId, draft.id, { auto: true, sendAt });
        queued.push(company);
        left--;
      } catch (err: any) {
        // The draft stays, so the user can see it and send it.
        this.logger.warn(`Automatic email for application ${app.id} was not released: ${String(err?.message ?? err).slice(0, 160)}`);
      }
    }
    if (queued.length) {
      await this.notifications.notify(userId, {
        kind: 'info',
        title: queued.length === 1 ? `An email to ${queued[0]} goes out in ${HOLD_MINUTES} minutes` : `${queued.length} emails to hiring teams go out in ${HOLD_MINUTES} minutes`,
        body: 'Read or stop them in Referrals.',
        link: '/outreach?show=emails',
      });
    }
    return queued.length;
  }

  private async mayWriteTo(userId: string, email: string): Promise<boolean> {
    if (await this.prisma.recruiterEmailBlock.findUnique({ where: { userId_email: { userId, email } } })) return false;
    return !(await this.emails.recentlyWritten(userId, { id: '', toEmail: email }));
  }
}
