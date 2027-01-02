import { KEPT_FROM_LINKEDIN } from '../applications/statuses';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { PrismaService } from '../prisma/prisma.service';
import { findHiringAddress } from './company-site';
import { DAY } from './rules';

const PER_RUN = 24;
const AGAIN_DAYS = 30;

/** Reads the sites of companies behind the jobs of users who turned automatic emails on, each once a month. */
@Injectable()
export class CompanyAddressFinder {
  private readonly logger = new Logger(CompanyAddressFinder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  @Cron('5,35 * * * *')
  async findDue(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'company-addresses', 20 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date, find = findHiringAddress): Promise<number> {
    const users = await this.prisma.recruiterEmailSettings.findMany({ where: { enabled: true, autoSend: true }, select: { userId: true } });
    if (!users.length) return 0;
    const due = { OR: [{ hiringEmailCheckedAt: null }, { hiringEmailCheckedAt: { lt: new Date(now.getTime() - AGAIN_DAYS * DAY) } }] };
    const companiesWith = (which: Prisma.ApplicationWhereInput, take: number, not: string[] = []) => {
      const wanted = { isActive: true, applications: { some: { userId: { in: users.map((u) => u.userId) }, archivedAt: null, recruiterEmails: { none: {} }, recruiterEmailSkippedAt: null, ...which } } };
      return this.prisma.company.findMany({
        where: { ...due, ...(not.length ? { id: { notIn: not } } : {}), jobListings: { some: wanted } },
        orderBy: { hiringEmailCheckedAt: { sort: 'asc', nulls: 'first' } },
        take,
        select: { id: true, name: true, domain: true, atsBoardToken: true, jobListings: { where: wanted, take: 10, select: { title: true, description: true, location: true } } },
      });
    };
    // Where the user has applied comes first: a note to the team helps those applications now.
    const companies = await companiesWith({ appliedAt: { not: null } }, PER_RUN);
    if (companies.length < PER_RUN) companies.push(...(await companiesWith({ OR: [{ matchScore: { gte: 70 } }, KEPT_FROM_LINKEDIN] }, PER_RUN - companies.length, companies.map((c) => c.id))));
    let found = 0;
    const one = async (c: (typeof companies)[number]) => {
      const hit = await find({ name: c.name, domain: c.domain, boardToken: c.atsBoardToken, jobs: c.jobListings }).catch((e: Error) => {
        this.logger.warn(`Reading the site of ${c.name} failed: ${e.message}`);
        return null;
      });
      await this.prisma.company.update({ where: { id: c.id }, data: { hiringEmail: hit?.email ?? null, hiringEmailUrl: hit?.url ?? null, hiringEmailCheckedAt: now } });
      if (hit) found++;
    };
    // Four companies side by side; one page at a time on each site.
    for (let i = 0; i < companies.length; i += 4) await Promise.all(companies.slice(i, i + 4).map(one));
    return found;
  }
}
