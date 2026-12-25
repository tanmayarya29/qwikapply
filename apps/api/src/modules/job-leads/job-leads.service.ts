import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { GmailService } from '../gmail/gmail.service';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { ALERT_SENDERS, parseAlertEmail } from './alert-email';

const DAY = 86_400_000;
const SHOW_DAYS = 7;
const KEEP_DAYS = 30;

const PUBLIC_FIELDS = { id: true, source: true, title: true, company: true, location: true, url: true, emailedAt: true } as const;

/**
 * Jobs from the alert emails LinkedIn and Indeed already send the user. We read those emails only, never the sites, and
 * keep the job's title, company, place and plain link. The user opens the posting; nothing here applies to anything.
 */
@Injectable()
export class JobLeadsService {
  private readonly logger = new Logger(JobLeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly gmail: GmailService,
  ) {}

  list(userId: string, source?: 'linkedin' | 'indeed') {
    return this.prisma.jobLead.findMany({
      where: { userId, dismissedAt: null, ...(source ? { source } : {}), emailedAt: { gte: new Date(Date.now() - SHOW_DAYS * DAY) } },
      orderBy: [{ emailedAt: 'desc' }, { id: 'asc' }],
      take: 50,
      select: PUBLIC_FIELDS,
    });
  }

  async dismiss(userId: string, id: string): Promise<void> {
    // Kept as a row, so the next read of the same email does not bring it back.
    const { count } = await this.prisma.jobLead.updateMany({ where: { id, userId }, data: { dismissedAt: new Date() } });
    if (!count) throw new NotFoundException('Job not found');
  }

  @Cron('20 * * * *')
  async readHourly(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'job-alert-emails', 50 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date): Promise<number> {
    await this.prisma.jobLead.deleteMany({ where: { emailedAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY) } } });
    const mailboxes = await this.prisma.gmailConfig.findMany({ where: { status: 'active' }, select: { userId: true } });
    const paused = await usersWhoPaused(this.prisma, 'mail');
    let added = 0;
    for (const { userId } of mailboxes) {
      if (paused.has(userId)) continue;
      try {
        added += await this.readFor(userId, now);
      } catch (err: any) {
        this.logger.warn(`Could not read job alerts for user ${userId}: ${String(err?.message ?? err).slice(0, 160)}`);
      }
    }
    return added;
  }

  private async readFor(userId: string, now: Date): Promise<number> {
    const emails = await this.gmail.htmlEmailsFrom(userId, ALERT_SENDERS, new Date(now.getTime() - 2 * DAY));
    const data = emails.flatMap((e) => parseAlertEmail(e.html).map((lead) => ({ ...lead, userId, emailedAt: e.date })));
    if (!data.length) return 0;
    const { count } = await this.prisma.jobLead.createMany({ data, skipDuplicates: true });
    return count;
  }
}
