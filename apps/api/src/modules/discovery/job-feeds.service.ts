import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { stripHtml, whoCanApply } from './discovery.util';
import {
  type FeedJob,
  type FeedSource,
  isAdzunaEnabled,
  isArbeitnowEnabled,
  isPersonalFeedsEnabled,
  isTheMuseEnabled,
  isUsaJobsEnabled,
  jobicyStatus,
  readAdzuna,
  readArbeitnow,
  readHimalayas,
  readJobicy,
  readPersonio,
  readPlatsbanken,
  readRecruitee,
  readRemoteOk,
  readRemotive,
  readTheMuse,
  readUsaJobs,
  readWeWorkRemotely,
} from './job-feeds';
import { TECH_TITLE_RE } from './starter-companies';

/** A job the feed has not confirmed for this long is closed; it reopens if the feed lists it again. */
const STALE_MS = 3 * 86_400_000;
const STATUS_BATCH = 100;

const sameTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const READERS: ReadonlyArray<{ source: FeedSource; read: (pause: () => Promise<void>) => AsyncGenerator<FeedJob[]>; enabled?: () => boolean }> = [
  { source: 'himalayas', read: readHimalayas },
  { source: 'jobicy', read: readJobicy },
  { source: 'remoteok', read: readRemoteOk },
  { source: 'platsbanken', read: readPlatsbanken },
  { source: 'remotive', read: readRemotive, enabled: isPersonalFeedsEnabled },
  { source: 'weworkremotely', read: readWeWorkRemotely },
  { source: 'arbeitnow', read: readArbeitnow, enabled: isArbeitnowEnabled },
  { source: 'recruitee', read: readRecruitee },
  { source: 'personio', read: readPersonio },
  { source: 'usajobs', read: readUsaJobs, enabled: isUsaJobsEnabled },
  { source: 'adzuna', read: readAdzuna, enabled: isAdzunaEnabled },
  { source: 'themuse', read: readTheMuse, enabled: isTheMuseEnabled },
];

const FEED_SOURCES: FeedSource[] = READERS.map((r) => r.source);

/**
 * Jobs from public feeds and opt-in country connectors.
 * - Himalayas & Jobicy allow commercial use when the source is named and the apply link stays theirs.
 * - Remote OK asks for a followed link to its page and its name, never its logo.
 * - Platsbanken (Swedish employment service) publishes its ads as CC0.
 * - Remotive's public API (max 4x/day, credited and linked back) may not be used to collect sign-ups: personal installs only.
 * - We Work Remotely lets anyone use its RSS feeds when the links go back to it.
 * - Arbeitnow's free API (linked back) is for non-commercial use: personal installs only.
 * - Recruitee & Personio read public employer JSON/XML feeds directly (add extra slugs via RECRUITEE_BOARDS / PERSONIO_BOARDS).
 * - USAJOBS, Adzuna, and The Muse stay idle (0 requests) unless their official API keys are configured.
 *   Adzuna wants a paid licence for jobs shown behind a login; The Muse allows personal, non-commercial use only.
 */
@Injectable()
export class JobFeedsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(JobFeedsService.name);

  /** Replaceable in tests. Gentle randomized spacing between feed requests. */
  pause: () => Promise<void> = () => new Promise((r) => setTimeout(r, 1100 + Math.floor(Math.random() * 1300)));

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** Fetch feed jobs on first boot instead of waiting 6 hours on a fresh install. */
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || !this.prisma.jobListing?.findFirst) return;
    if (await this.prisma.jobListing.findFirst({ where: { platform: { in: FEED_SOURCES } }, select: { id: true } })) return;
    void this.runScheduledFeeds();
  }

  /** Every 6 hours, half past, so it does not start together with the company boards. Hourly matching picks the jobs up. */
  @Cron('30 */6 * * *')
  async runScheduledFeeds() {
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'job-feeds', 5 * 60 * 60, () => this.syncAll());
  }

  async syncAll() {
    const failed: string[] = [];
    for (const { source, read, enabled } of READERS) {
      if (enabled && !enabled()) {
        // Nobody checks these jobs any more, and the source's terms may be why: they go.
        await this.prisma.jobListing.updateMany({ where: { platform: source, isActive: true }, data: { isActive: false } });
        continue;
      }
      let stored = 0;
      try {
        for await (const jobs of read(this.pause)) for (const job of jobs) if (await this.store(job)) stored++;
        if (source === 'jobicy') await this.checkJobicy();
      } catch (err: any) {
        failed.push(`${source}: ${err.message}`);
      }
      const closed = await this.closeStale(source);
      this.logger.log(`${source}: ${stored} stored, ${closed} closed`);
    }
    // Every feed had its turn; now let the run be recorded as failed.
    if (failed.length) throw new Error(failed.join('; '));
  }

  private async store(job: FeedJob): Promise<boolean> {
    if (!TECH_TITLE_RE.test(job.title)) return false;
    const company =
      (await this.prisma.company.findFirst({ where: { name: { equals: job.companyName, mode: 'insensitive' } }, select: { id: true } })) ??
      (await this.prisma.company.create({ data: { name: job.companyName }, select: { id: true } }));
    // The company's own board, or the other feed, may already list this job.
    const others = await this.prisma.jobListing.findMany({
      where: { companyId: company.id, isActive: true, platform: { not: job.source } },
      select: { title: true },
    });
    if (others.some((o) => sameTitle(o.title) === sameTitle(job.title))) return false;

    const description = stripHtml(job.descriptionHtml) || job.title;
    const data = {
      platform: job.source, externalId: job.externalId, title: job.title, location: job.location,
      description, salary: job.salary ?? null, jobType: job.jobType ?? null,
      postedAt: job.postedAt ?? null, isActive: true, missedSyncs: 0, scrapedAt: new Date(),
      ...whoCanApply({ title: job.title, location: job.location, description }),
    };
    await this.prisma.jobListing.upsert({ where: { url: job.url }, create: { companyId: company.id, url: job.url, ...data }, update: data });
    return true;
  }

  /** Jobicy lists a job for 7 days only, so older ones are asked about by id. */
  private async checkJobicy() {
    const rows = await this.prisma.jobListing.findMany({ where: { platform: 'jobicy', isActive: true }, select: { externalId: true } });
    const ids = rows.map((r) => r.externalId).filter((id): id is string => !!id);
    for (let i = 0; i < ids.length; i += STATUS_BATCH) {
      const { open, closed } = await jobicyStatus(ids.slice(i, i + STATUS_BATCH));
      await this.prisma.jobListing.updateMany({ where: { platform: 'jobicy', externalId: { in: open } }, data: { scrapedAt: new Date() } });
      await this.prisma.jobListing.updateMany({ where: { platform: 'jobicy', externalId: { in: closed } }, data: { isActive: false } });
      await this.pause();
    }
  }

  private async closeStale(source: FeedSource): Promise<number> {
    const where = { platform: source, isActive: true, scrapedAt: { lt: new Date(Date.now() - STALE_MS) } };
    return (await this.prisma.jobListing.updateMany({ where, data: { isActive: false } })).count;
  }
}
