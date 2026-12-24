import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { stripHtml } from './discovery.util';
import { type FeedJob, type FeedSource, jobicyStatus, readHimalayas, readJobicy } from './job-feeds';
import { TECH_TITLE_RE } from './starter-companies';

/** A job the feed has not confirmed for this long is closed; it reopens if the feed lists it again. */
const STALE_MS = 3 * 86_400_000;
const STATUS_BATCH = 100;

const sameTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Remote jobs from Himalayas and Jobicy, whose terms (read 2026-12-24) allow commercial use when the source is named and
 * the apply link stays theirs. Himalayas jobs must not be passed on, so never put them in public JobPosting data.
 */
@Injectable()
export class JobFeedsService {
  private readonly logger = new Logger(JobFeedsService.name);

  /** Replaceable in tests. */
  pause: () => Promise<void> = () => new Promise((r) => setTimeout(r, 1500));

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** Every 6 hours, half past, so it does not start together with the company boards. Hourly matching picks the jobs up. */
  @Cron('30 */6 * * *')
  async runScheduledFeeds() {
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'job-feeds', 5 * 60 * 60, () => this.syncAll());
  }

  async syncAll() {
    const failed: string[] = [];
    for (const [source, read] of [['himalayas', readHimalayas], ['jobicy', readJobicy]] as const) {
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
    // Both feeds had their turn; now let the run be recorded as failed.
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

    const data = {
      platform: job.source, externalId: job.externalId, title: job.title, location: job.location,
      description: stripHtml(job.descriptionHtml) || job.title, salary: job.salary ?? null, jobType: job.jobType ?? null,
      postedAt: job.postedAt ?? null, isActive: true, missedSyncs: 0, scrapedAt: new Date(),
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
