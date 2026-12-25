import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { JobLead } from '@prisma/client';
import { createHash } from 'crypto';
import { ALERT_PLATFORM, MANUAL_APPLY_PLATFORMS } from '../../common/manual-apply';
import { AppStatus } from '../applications/statuses';
import { ALERT_ONLY_SITES } from '../job-leads/alert-email';
import { ALERT_SITE_DAYS } from '../job-leads/job-leads.service';
import { STARTED_OR_SENT } from '../jobs/same-job';
import { companyKeys } from '../linkedin-connections/company-names';
import { roleFit, scoreByRules } from '../matching/rules-match';
import { rulesProfileOf } from '../matching/rules-profile';
import { PrismaService } from '../prisma/prisma.service';
import type { JobSitesDto, LeadApplicationDto } from './dto/job-sites.dto';
import { placesMeet, sameCompany, sameTitle, withoutCut } from './same-role';

const DAY_MS = 86_400_000;
const SITE_NAME: Record<string, string> = { instahyre: 'Instahyre', naukri: 'Naukri', foundit: 'Foundit' };
const opensEmail = (url: string) => url.startsWith('https://mail.google.com/');

/**
 * Instahyre, Naukri and Foundit. Their terms keep tools off their sites, so nothing here contacts them: the jobs come
 * from the alert emails they send the user. The same role on the company's own board can be applied to as usual.
 */
@Injectable()
export class JobSitesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string, now = new Date()): Promise<JobSitesDto> {
    const [mailbox, leads, sent, profile] = await Promise.all([
      this.prisma.gmailConfig.findUnique({ where: { userId }, select: { status: true } }),
      this.prisma.jobLead.findMany({
        where: { userId, dismissedAt: null, source: { in: [...ALERT_ONLY_SITES] }, emailedAt: { gte: new Date(now.getTime() - ALERT_SITE_DAYS * DAY_MS) } },
        orderBy: [{ emailedAt: 'desc' }, { id: 'asc' }],
        take: 300,
      }),
      this.prisma.application.findMany({ where: { userId, ...STARTED_OR_SENT }, select: { job: { select: { title: true, location: true, company: { select: { name: true } } } } } }),
      rulesProfileOf(this.prisma, userId, now),
    ]);
    const open = leads.filter((l) => !sent.some(({ job }) => sameCompany(l.company, job.company.name) && sameTitle(l.title, job.title) && placesMeet(l.location, job.location)));
    const postings = await this.postingsOf(open);
    const ranked = open
      .map((l) => ({
        source: l.source,
        score: profile ? (scoreByRules({ title: l.title, description: l.skills.join(', ') }, profile)?.score ?? 0) : 0,
        job: {
          id: l.id, title: l.title, company: l.company, location: l.location, url: l.url, opensEmail: opensEmail(l.url), skills: l.skills, emailedAt: l.emailedAt,
          matchesRole: !!profile && roleFit(l.title, profile.roles) === 1,
          companyPosting: postingFor(l, postings),
        },
      }))
      .sort((a, b) => b.score - a.score || b.job.emailedAt.getTime() - a.job.emailedAt.getTime());
    return {
      mailConnected: mailbox?.status === 'active',
      sites: ALERT_ONLY_SITES.map((site) => ({
        site,
        jobs: ranked.filter((r) => r.source === site).map(({ job: { companyPosting: p, ...job } }) => ({ ...job, companyPosting: p && { title: p.title, location: p.location, url: p.url } })),
      })),
    };
  }

  async takeCompanyPosting(userId: string, leadId: string, now = new Date()): Promise<LeadApplicationDto> {
    const lead = await this.lead(userId, leadId);
    const posting = postingFor(lead, await this.postingsOf([lead]));
    if (!posting) throw new NotFoundException('The company’s own posting is no longer open. Apply on the job site instead.');
    const where = { userId_jobId: { userId, jobId: posting.id } };
    const before = await this.prisma.application.findUnique({ where, select: { id: true } });
    if (before) return { applicationId: before.id };
    const profile = await rulesProfileOf(this.prisma, userId, now);
    const { description } = await this.prisma.jobListing.findUniqueOrThrow({ where: { id: posting.id }, select: { description: true } });
    const fit = profile && scoreByRules({ title: posting.title, description }, profile);
    const app = await this.prisma.application.upsert({
      where,
      update: {},
      create: {
        userId, jobId: posting.id, status: AppStatus.MATCHED, matchScore: fit?.score ?? null, matchReason: fit?.reason ?? null, matchSource: 'rules',
        timeline: { create: { status: 'MATCHED', details: `From a ${SITE_NAME[lead.source]} alert email`, automated: false } },
      },
      select: { id: true },
    });
    return { applicationId: app.id };
  }

  async applied(userId: string, leadId: string, now = new Date()): Promise<LeadApplicationDto> {
    const lead = await this.lead(userId, leadId);
    const name = withoutCut(lead.company ?? '');
    if (!name) throw new BadRequestException('The email doesn’t name the company, so this can’t be tracked.');
    // Each user keeps their own copy, and a second press finds the first.
    const mark = createHash('sha256').update(`${userId} ${lead.jobKey}`).digest('hex').slice(0, 24);
    const url = opensEmail(lead.url) ? lead.url.replace('/mail/#', `/mail/?job=${mark}#`) : `${lead.url}#${mark}`;
    const [profile, known] = await Promise.all([
      rulesProfileOf(this.prisma, userId, now),
      this.prisma.company.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    const title = withoutCut(lead.title);
    const description = lead.skills.length ? `Skills: ${lead.skills.join(', ')}` : '';
    const fit = profile && scoreByRules({ title, description }, profile);
    const companyId = known?.id ?? (await this.prisma.company.create({ data: { name }, select: { id: true } })).id;
    const job = await this.prisma.jobListing.upsert({
      where: { url },
      update: {},
      // Not active: it is this user's record, not a posting to offer anyone.
      create: { companyId, title, url, platform: ALERT_PLATFORM, location: lead.location, description, isActive: false },
      select: { id: true },
    });
    const app = await this.prisma.application.upsert({
      where: { userId_jobId: { userId, jobId: job.id } },
      update: {},
      create: {
        userId, jobId: job.id, status: AppStatus.SUBMITTED, appliedAt: now, matchScore: fit?.score ?? null, matchReason: fit?.reason ?? null, matchSource: 'rules',
        timeline: { create: { status: AppStatus.SUBMITTED, details: `You applied on ${SITE_NAME[lead.source]}`, automated: false } },
      },
      select: { id: true },
    });
    await this.prisma.jobLead.update({ where: { id: lead.id }, data: { dismissedAt: now } });
    return { applicationId: app.id };
  }

  private async lead(userId: string, id: string): Promise<JobLead> {
    const lead = await this.prisma.jobLead.findFirst({ where: { id, userId, source: { in: [...ALERT_ONLY_SITES] } } });
    if (!lead) throw new NotFoundException('Job not found');
    return lead;
  }

  /** Open postings of the leads' companies, on boards where the app may apply. */
  private async postingsOf(leads: JobLead[]) {
    const names = [...new Set(leads.flatMap((l) => companyKeys(l.company)?.key.split(' ')[0] ?? []))];
    if (!names.length) return [];
    const companies = await this.prisma.company.findMany({
      where: { jobListings: { some: { isActive: true } }, OR: names.map((n) => ({ name: { contains: n, mode: 'insensitive' as const } })) },
      select: { id: true, name: true },
    });
    const ids = companies.filter((c) => leads.some((l) => sameCompany(l.company, c.name))).map((c) => c.id);
    if (!ids.length) return [];
    return this.prisma.jobListing.findMany({
      where: { companyId: { in: ids }, isActive: true, platform: { notIn: MANUAL_APPLY_PLATFORMS } },
      orderBy: [{ postedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      select: { id: true, title: true, location: true, url: true, company: { select: { name: true } } },
    });
  }
}

type Posting = { id: string; title: string; location: string | null; url: string; company: { name: string } };
const postingFor = (l: JobLead, postings: Posting[]): Posting | null =>
  postings.find((p) => sameCompany(l.company, p.company.name) && sameTitle(l.title, p.title) && placesMeet(l.location, p.location)) ?? null;
