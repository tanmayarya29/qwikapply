import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { GmailService } from '../gmail/gmail.service';
import { homeOf } from '../jobs/only-sponsored';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { ALERT_ONLY_SITES, ALERT_SENDERS, parseAlertEmail, type LeadSource } from './alert-email';
import { leadVisa, sponsorsOf, type LeadVisa } from './lead-visa';

const DAY = 86_400_000;
const SHOW_DAYS = 7;
const KEEP_DAYS = 30;
/** Naukri and Foundit write about every two weeks, so a new mailbox is read that far back once. */
export const ALERT_SITE_DAYS = 15;

const PUBLIC_FIELDS = { id: true, source: true, title: true, company: true, location: true, url: true, emailedAt: true } as const;

/** Opens one email in the user's own Gmail. */
const emailLink = (messageId: string | null): string | null => {
  const id = messageId?.trim().replace(/^<|>$/g, '');
  return id ? `https://mail.google.com/mail/#search/${encodeURIComponent(`rfc822msgid:${id}`)}` : null;
};

/**
 * Jobs from the alert emails that job sites already send the user. We read those emails only, never the sites, and
 * keep the job's title, company, place and plain link (or a link to the email, where the site allows none). The user opens the posting; nothing here applies to anything.
 */
@Injectable()
export class JobLeadsService {
  private readonly logger = new Logger(JobLeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly gmail: GmailService,
  ) {}

  /** LinkedIn and Indeed. The other sites have their own page (job-sites). */
  list(userId: string, source?: 'linkedin' | 'indeed') {
    return this.prisma.jobLead.findMany({
      where: { userId, dismissedAt: null, source: source ?? { in: ['linkedin', 'indeed'] }, emailedAt: { gte: new Date(Date.now() - SHOW_DAYS * DAY) } },
      orderBy: [{ emailedAt: 'desc' }, { id: 'asc' }],
      take: 200,
      select: PUBLIC_FIELDS,
    });
  }

  /** The same jobs with what is known about a visa. Someone who wants jobs abroad only with one does not see those where nobody is known to sponsor. */
  async listForUser(userId: string) {
    const [leads, home, prefs] = await Promise.all([
      this.list(userId),
      homeOf(this.prisma, userId),
      this.prisma.jobPreference.findUnique({ where: { userId }, select: { abroadIfSponsored: true } }),
    ]);
    const sponsors = await sponsorsOf(this.prisma, leads.map((l) => l.company));
    const order = (visa: LeadVisa) => (visa === 'not_needed' ? 0 : visa === 'may_sponsor' ? 1 : 2);
    return leads
      .map((l) => ({ ...l, visa: leadVisa(l, home, sponsors(l.company)) }))
      .filter((l) => !(prefs?.abroadIfSponsored && l.visa === 'unknown'))
      .sort((a, b) => order(a.visa) - order(b.visa))
      .slice(0, 50);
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
    const known = await this.prisma.jobLead.findMany({ where: { userId }, distinct: ['source'], select: { source: true } });
    const unseen = ALERT_ONLY_SITES.filter((s) => !known.some((k) => k.source === s));
    const usual = (Object.keys(ALERT_SENDERS) as LeadSource[]).filter((s) => !unseen.some((u) => u === s));
    const read = (sources: readonly LeadSource[], days: number) =>
      sources.length ? this.gmail.htmlEmailsFrom(userId, sources.flatMap((s) => ALERT_SENDERS[s]), new Date(now.getTime() - days * DAY)) : [];
    const emails = [...(await read(usual, 2)), ...(await read(unseen, ALERT_SITE_DAYS))];
    const data = emails.flatMap((e) =>
      parseAlertEmail(e.html, e.subject).flatMap((lead) => {
        const url = lead.url ?? emailLink(e.messageId);
        return url ? [{ ...lead, url, userId, emailedAt: e.date }] : [];
      }),
    );
    if (!data.length) return 0;
    const { count } = await this.prisma.jobLead.createMany({ data, skipDuplicates: true });
    return count;
  }
}
