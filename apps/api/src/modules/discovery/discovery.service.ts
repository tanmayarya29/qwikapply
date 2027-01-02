import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PlanService } from '../billing/plan.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { PrismaService } from '../prisma/prisma.service';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { AtsHttpError } from '../ats/ats-http';
import { AtsRegistry } from '../ats/ats.registry';
import type { AtsId, DiscoveredJob } from '../ats/ats.types';
import { MAX_HOME_POST_AGE_DAYS } from '../matching/matching.logic';
import { MatchingService } from '../matching/matching.service';
import { FollowCompanyDto } from './dto/discovery.dto';
import { ALL_BOARDS } from './boards';
import { careerPageUrl, TECH_TITLE_RE } from './starter-companies';
import { cleanKeywords, ensureProtocol, stripHtml, titleCaseToken, whoCanApply } from './discovery.util';

export interface SyncResult {
  fetched: number;
  upserted: number;
  deactivated: number;
}

const UPSERT_CONCURRENCY = 10;
/** A board that keeps answering "no such board" this long is gone, and its jobs with it. */
const BOARD_GONE_MS = 24 * 3600 * 1000;

@Injectable()
export class DiscoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DiscoveryService.name);

  /** Replaceable in tests. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));
  interCompanyDelayMs = 1000;
  private syncing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ats: AtsRegistry,
    private readonly matching: MatchingService,
    private readonly ephemeral: EphemeralStoreService,
    @Optional() private readonly plans?: PlanService,
  ) {}

  private runLocked(name: string, ttlSeconds: number, fn: () => Promise<void>) {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, name, ttlSeconds, fn);
  }

  // ---- follow --------------------------------------------------------

  async follow(userId: string, dto: FollowCompanyDto) {
    if (!dto.careersUrl && !dto.companyId) throw new BadRequestException('Provide careersUrl or companyId');
    if (this.plans) {
      const [count, limits] = await Promise.all([
        this.prisma.careerMonitor.count({ where: { userId, isActive: true } }),
        this.plans.limits(userId),
      ]);
      if (count >= limits.maxFollows) throw new ForbiddenException(`Your plan can follow up to ${limits.maxFollows} companies`);
    }
    const keywords = cleanKeywords(dto.keywords);

    let url: URL | null = null;
    if (dto.careersUrl) url = await assertPublicHttpUrl(ensureProtocol(dto.careersUrl));
    const adapter = url ? this.ats.forUrl(url.toString()) : null;
    const parsed = adapter && url ? adapter.parseUrl(url.toString()) : null;

    let company: { id: string; careerPageUrl: string | null; atsProvider: string | null };
    if (dto.companyId) {
      const existing = await this.prisma.company.findUnique({
        where: { id: dto.companyId },
        select: { id: true, careerPageUrl: true, atsProvider: true },
      });
      if (!existing) throw new NotFoundException('Company not found');
      company = existing;
    } else if (adapter && parsed) {
      company = await this.prisma.company.upsert({
        where: { atsProvider_atsBoardToken: { atsProvider: adapter.id, atsBoardToken: parsed.boardToken } },
        update: {},
        create: {
          name: dto.companyName?.trim() || titleCaseToken(parsed.boardToken),
          careerPageUrl: url!.toString(),
          atsProvider: adapter.id,
          atsBoardToken: parsed.boardToken,
        },
        select: { id: true, careerPageUrl: true, atsProvider: true },
      });
    } else {
      company = await this.findOrCreateByDomain(url!, dto.companyName);
    }

    const careerUrl = url?.toString() ?? company.careerPageUrl;
    if (!careerUrl) throw new BadRequestException('Company has no careers URL; provide careersUrl');

    const monitor = await this.prisma.careerMonitor.upsert({
      where: { userId_companyId: { userId, companyId: company.id } },
      update: { careerUrl, keywords, isActive: true },
      create: { userId, companyId: company.id, careerUrl, keywords },
    });

    if (company.atsProvider) {
      void this.syncAndMatch(company.id, [userId]).catch((err: any) =>
        this.logger.warn(`Initial sync for ${company.id} failed: ${err.message}`));
    }
    return { ...monitor, atsProvider: company.atsProvider, companyId: company.id };
  }

  private async findOrCreateByDomain(url: URL, companyName?: string) {
    const domain = url.hostname.replace(/^www\./, '');
    const select = { id: true, careerPageUrl: true, atsProvider: true } as const;
    const found = await this.prisma.company.findFirst({ where: { domain }, select });
    if (found) return found;
    try {
      return await this.prisma.company.create({
        data: {
          name: companyName?.trim() || titleCaseToken(domain.split('.')[0]),
          domain,
          careerPageUrl: url.toString(),
        },
        select,
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const again = await this.prisma.company.findFirst({ where: { domain }, select });
        if (again) return again;
      }
      throw err;
    }
  }

  listFollows(userId: string) {
    return this.prisma.careerMonitor.findMany({
      where: { userId },
      include: {
        company: {
          select: {
            id: true, name: true, logoUrl: true, domain: true, careerPageUrl: true, atsProvider: true,
            _count: { select: { jobListings: { where: { isActive: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** One followed company with its open roles. Only the follower can read it. */
  async followDetail(userId: string, id: string) {
    const monitor = await this.prisma.careerMonitor.findFirst({
      where: { id, userId },
      include: {
        company: {
          select: {
            id: true, name: true, logoUrl: true, domain: true, careerPageUrl: true, atsProvider: true,
            _count: { select: { jobListings: { where: { isActive: true } } } },
            jobListings: {
              where: { isActive: true },
              orderBy: { postedAt: { sort: 'desc', nulls: 'last' } },
              take: 100,
              select: { id: true, title: true, location: true, url: true, postedAt: true },
            },
          },
        },
      },
    });
    if (!monitor) throw new NotFoundException('Follow not found');
    const { company, ...rest } = monitor;
    const { jobListings, ...co } = company;
    return { ...rest, company: co, roles: jobListings };
  }

  /** "Check now": re-reads the company's job board, then matches for this user in the background. */
  async checkNow(userId: string, id: string) {
    const monitor = await this.prisma.careerMonitor.findFirst({ where: { id, userId }, select: { id: true, companyId: true } });
    if (!monitor) throw new NotFoundException('Follow not found');
    const got = await this.ephemeral.acquireLock(`follow-check:${id}`, 60);
    if (!got) throw new HttpException('Checked a moment ago. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    const result = await this.syncCompany(monitor.companyId);
    if (!result) return { supported: false, fetched: 0, upserted: 0, deactivated: 0, lastChecked: null };
    void this.matching.matchForUsers([userId]).catch((err: any) => this.logger.warn(`Match after check failed: ${err.message}`));
    const fresh = await this.prisma.careerMonitor.findUnique({ where: { id }, select: { lastChecked: true } });
    return { supported: true, ...result, lastChecked: fresh?.lastChecked ?? null };
  }

  async unfollow(userId: string, id: string) {
    const monitor = await this.prisma.careerMonitor.findFirst({ where: { id, userId }, select: { id: true } });
    if (!monitor) throw new NotFoundException('Follow not found');
    await this.prisma.careerMonitor.delete({ where: { id } });
    return { deleted: true };
  }

  // ---- sync ----------------------------------------------------------

  /** Pulls the company's public ATS board and mirrors it into job_listings. Returns null for non-ATS companies. */
  async syncCompany(companyId: string): Promise<SyncResult | null> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (!company.atsProvider || !company.atsBoardToken) return null;

    const adapter = this.ats.get(company.atsProvider as AtsId);
    // A failed fetch throws here, before anything is deactivated.
    const jobs = await adapter.listJobs(company.atsBoardToken).catch(async (err) => {
      if (err instanceof AtsHttpError && err.status === 404) await this.closeIfGone(company);
      throw err;
    });
    const now = new Date();
    const platform = adapter.id;
    const followed = await this.prisma.careerMonitor.findFirst({ where: { companyId, isActive: true }, select: { id: true } });
    // Matching never looks at a post this old, so a board nobody follows doesn't bring it in.
    const oldest = now.getTime() - MAX_HOME_POST_AGE_DAYS * 24 * 3600 * 1000;
    const toStore = followed ? jobs : jobs.filter((j) => TECH_TITLE_RE.test(j.title) && !(j.postedAt && j.postedAt.getTime() < oldest));

    let upserted = 0;
    for (let i = 0; i < toStore.length; i += UPSERT_CONCURRENCY) {
      const chunk = toStore.slice(i, i + UPSERT_CONCURRENCY);
      await Promise.all(
        chunk.map(async (j) => {
          try {
            await this.storeJob(companyId, j, now);
            upserted++;
          } catch (err: any) {
            this.logger.warn(`Failed to upsert "${j.title}" (${j.url}): ${err.message}`);
          }
        }),
      );
    }

    // An empty board is more often a fault than a company closing every role, so it never closes jobs. Otherwise a job
    // closes on its second complete sync in a row without it.
    let closed = 0;
    if (jobs.length > 0) {
      const missing = { companyId, platform, isActive: true, url: { notIn: jobs.map((j) => j.url) } };
      closed = (await this.prisma.jobListing.updateMany({ where: { ...missing, missedSyncs: { gte: 1 } }, data: { isActive: false } })).count;
      await this.prisma.jobListing.updateMany({ where: missing, data: { missedSyncs: { increment: 1 } } });
    }

    await this.prisma.company.update({ where: { id: companyId }, data: { lastScrapedAt: now } });
    await this.prisma.careerMonitor.updateMany({ where: { companyId, isActive: true }, data: { lastChecked: now } });
    this.logger.log(`Synced ${company.name} (${platform}/${company.atsBoardToken}): ${jobs.length} fetched, ${closed} deactivated`);
    return { fetched: jobs.length, upserted, deactivated: closed };
  }

  private async closeIfGone(company: { id: string; name: string; lastScrapedAt: Date | null }) {
    if (!company.lastScrapedAt || Date.now() - company.lastScrapedAt.getTime() < BOARD_GONE_MS) return;
    const { count } = await this.prisma.jobListing.updateMany({ where: { companyId: company.id, isActive: true }, data: { isActive: false } });
    if (count) this.logger.warn(`${company.name} has no job board any more: closed its ${count} jobs`);
  }

  private storeJob(companyId: string, j: DiscoveredJob, now: Date) {
    const description = j.descriptionText?.trim() || stripHtml(j.descriptionHtml) || j.title;
    const fields = {
      platform: j.ats, externalId: j.externalId, title: j.title, location: j.location ?? null, description,
      salary: j.salary ?? null, postedAt: j.postedAt ?? null, isActive: true, missedSyncs: 0, scrapedAt: now,
      ...whoCanApply({ title: j.title, location: j.location, description, remoteFrom: j.remoteFrom }),
    };
    return this.prisma.jobListing.upsert({ where: { url: j.url }, create: { companyId, url: j.url, ...fields }, update: fields });
  }

  /** Reads one open posting from a public job board and stores it. Null when the address is no such posting, or it closed. */
  async addPosting(url: string, companyName: string, now = new Date()): Promise<{ id: string } | null> {
    const adapter = this.ats.forUrl(url);
    const parsed = adapter?.parseUrl(url);
    if (!adapter || !parsed?.jobId) return null;
    const wanted = parsed.jobId.toLowerCase();
    const job = (await adapter.listJobs(parsed.boardToken)).find((j) => j.externalId.toLowerCase() === wanted);
    if (!job) return null;
    const board = { atsProvider: adapter.id, atsBoardToken: parsed.boardToken };
    const company = await this.prisma.company.upsert({
      where: { atsProvider_atsBoardToken: board },
      update: {},
      create: { name: companyName.trim() || titleCaseToken(parsed.boardToken), careerPageUrl: careerPageUrl(board), ...board },
      select: { id: true },
    });
    const { id } = await this.storeJob(company.id, job, now);
    return { id };
  }

  /** Sync one company then run matching for the given users. */
  async syncAndMatch(companyId: string, userIds: string[]) {
    const result = await this.syncCompany(companyId);
    if (result && userIds.length) await this.matching.matchForUsers(userIds);
    return result;
  }

  /** Cron: every 3 hours, sync every board in our list and all ATS-backed ones that someone follows or that have open jobs here, then match the affected users. */
  @Cron(CronExpression.EVERY_3_HOURS)
  async runScheduledSync() {
    // On a computer that sleeps, a pass can outlast its lock. A second one beside it would only read the same boards twice.
    if (this.syncing) return;
    this.syncing = true;
    try {
      await this.runLocked('discovery-sync', 2.5 * 60 * 60, () => this.syncAll());
    } finally {
      this.syncing = false;
    }
  }

  /** A new install has no jobs at all, so it fetches them now instead of at the next 3-hour tick. */
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || (await this.prisma.jobListing.findFirst({ select: { id: true } }))) return;
    void this.runScheduledSync();
  }

  private async ensureCompanies() {
    await this.prisma.company.createMany({
      data: ALL_BOARDS.map((c) => ({ ...c, careerPageUrl: careerPageUrl(c) })),
      skipDuplicates: true,
    });
  }

  /** Unlocked full pass (also used by the admin trigger). */
  async syncAll() {
    {
      await this.ensureCompanies();
      const companies = await this.prisma.company.findMany({
        where: {
          atsProvider: { not: null },
          atsBoardToken: { not: null },
          OR: [
            { careerMonitors: { some: { isActive: true } } },
            // Boards found through alert emails, and ones nobody follows any more: their jobs must still close when the company closes them.
            { jobListings: { some: { isActive: true } } },
            ...[...new Set(ALL_BOARDS.map((b) => b.atsProvider))].map((atsProvider) => ({
              atsProvider, atsBoardToken: { in: ALL_BOARDS.filter((b) => b.atsProvider === atsProvider).map((b) => b.atsBoardToken) },
            })),
          ],
        },
        // Longest unread first: a laptop that sleeps or restarts halfway goes on with the rest next time, not with the same ones again.
        orderBy: { lastScrapedAt: { sort: 'asc', nulls: 'first' } },
        select: { id: true, name: true, atsProvider: true, careerMonitors: { where: { isActive: true }, select: { userId: true } } },
      });
      this.logger.log(`Discovery sync for ${companies.length} ATS-backed compan${companies.length === 1 ? 'y' : 'ies'}`);

      const affected = new Set<string>();
      // One lane for each board service: they don't wait for each other, and none gets more than about one request a second.
      const lanes = new Map<string | null, typeof companies>();
      for (const c of companies) lanes.set(c.atsProvider, [...(lanes.get(c.atsProvider) ?? []), c]);
      await Promise.all([...lanes.values()].map(async (lane) => {
        for (const [i, c] of lane.entries()) {
          if (i) await this.sleep(Math.round(this.interCompanyDelayMs * (0.75 + Math.random() * 0.75)));
          try {
            await this.syncCompany(c.id);
            c.careerMonitors.forEach((m) => affected.add(m.userId));
          } catch (err: any) {
            this.logger.error(`Sync failed for ${c.name}: ${err.message}`);
          }
        }
      }));
      if (affected.size) await this.matching.matchForUsers([...affected]);
    }
  }
}
