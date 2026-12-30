import { POST_PLATFORM } from '../../common/manual-apply';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationsService } from '../applications/applications.service';
import { FeedQueryDto } from './dto/jobs.dto';
import { applyConcerns, type Concern } from './apply-rules';
import type { ApplyManyDto } from './dto/jobs-response.dto';
import { homeOf, onlySponsoredAbroad } from './only-sponsored';
import { byPlaceThenScore } from './place-rank';
import { homeCountry, remoteWhere, toRemote, toVisa, visaWhere } from './who-can-apply';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';

const DEFAULT_LIMIT = 20;
const DAY = 86_400_000;
const WINDOW = { day: DAY, week: 7 * DAY };

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
    private readonly personal: PersonalAnswersService,
  ) {}

  /** Open jobs whose title, company or place contains every word asked for, newest first. */
  async searchJobs(query?: string) {
    const words = (query ?? '').trim().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.length) return [];
    const rows = await this.prisma.jobListing.findMany({
      where: {
        isActive: true,
        platform: { not: POST_PLATFORM },
        AND: words.map((w) => {
          const has = { contains: w, mode: 'insensitive' as const };
          return { OR: [{ title: has }, { location: has }, { company: { name: has } }] };
        }),
      },
      orderBy: [{ postedAt: { sort: 'desc', nulls: 'last' } }, { scrapedAt: 'desc' }],
      take: DEFAULT_LIMIT,
      include: { company: { select: { name: true } } },
    });
    return rows.map(({ company, ...j }) => ({
      id: j.id, title: j.title, description: j.description, companyName: company.name, location: j.location, platform: j.platform, url: j.url, scrapedAt: j.scrapedAt,
    }));
  }

  /**
   * The user's matched/skipped applications, their own country first unless asked for the best score or the newest. Scores and
   * reasons come from the matching pipeline (MatchingService); nothing is computed here.
   */
  async feed(userId: string, q: FeedQueryDto = {}) {
    const limit = q.limit ?? DEFAULT_LIMIT;
    const [home, allowed] = await Promise.all([homeOf(this.prisma, userId), onlySponsoredAbroad(this.prisma, userId)]);
    const where: Prisma.ApplicationWhereInput = {
      userId,
      archivedAt: null,
      status: q.status ?? 'matched',
      // Also excludes legacy rows without a score (Postgres sorts NULLs first on desc).
      matchScore: { gte: q.minScore ?? 0 },
      // The company's own date. A posting without one is left out: we can't say it is new.
      ...(q.postedWithin || q.visa || q.remote || q.place || q.platform || allowed || (q.status ?? 'matched') === 'matched'
        ? {
            job: {
              ...(q.postedWithin || q.visa || q.remote || (q.status ?? 'matched') === 'matched' ? { isActive: true } : {}),
              ...(q.platform ? { platform: q.platform.trim().toLowerCase() } : {}),
              ...(q.postedWithin ? { postedAt: { gte: new Date(Date.now() - WINDOW[q.postedWithin]) } } : {}),
              AND: [...(q.place ? [{ countries: { hasSome: home } }] : []), ...(q.visa ? [visaWhere(q.visa, home)] : []), ...(q.remote ? [remoteWhere(home)] : []), ...(allowed ? [allowed] : [])],
            },
          }
        : {}),
    };
    const byPlace = home.length > 0 && (q.sort ?? 'home') === 'home';
    const page = byPlace ? await this.pageByPlace(where, home, q.cursor, limit + 1) : null;
    const found = await this.prisma.application.findMany({
      where: page ? { id: { in: page }, userId } : where,
      orderBy: [
        ...(q.sort === 'newest' ? [{ job: { postedAt: { sort: 'desc', nulls: 'last' } as const } }] : []),
        { matchScore: 'desc' as const },
        { id: 'asc' as const },
      ],
      take: limit + 1,
      ...(q.cursor && !page ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        matchScore: true,
        matchReason: true,
        matchSource: true,
        createdAt: true,
        job: {
          select: {
            id: true, title: true, url: true, location: true, platform: true, postedAt: true,
            description: true, requirements: true, salary: true, jobType: true,
            sponsorship: true, sponsorshipQuote: true, remote: true, countries: true,
            company: { select: { id: true, name: true, logoUrl: true, sponsorRecords: true } },
          },
        },
      },
    });
    const rows = page ? page.flatMap((id) => found.find((r) => r.id === id) ?? []) : found;
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((r) => {
      const { sponsorship: _s, sponsorshipQuote: _q, countries: _c, company: { sponsorRecords: _r, ...company }, ...job } = r.job;
      return {
        ...r,
        job: {
          ...job,
          company,
          requirements: Array.isArray(job.requirements) ? job.requirements.filter((x): x is string => typeof x === 'string') : [],
          homeCountry: homeCountry(r.job, home),
          visa: toVisa(r.job, home),
          remote: toRemote(r.job, home),
        },
      };
    });
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  /** Ids of one page in the order of byPlaceThenScore. The database can't sort by that, and a user has hundreds of matches, not millions. */
  private async pageByPlace(where: Prisma.ApplicationWhereInput, home: string[], cursor: string | undefined, take: number): Promise<string[]> {
    const select = { id: true, matchScore: true, job: { select: { countries: true, sponsorship: true, company: { select: { sponsorCountries: true } } } } } as const;
    const rows = await this.prisma.application.findMany({ where, select });
    // The last one shown may have been applied to since; its place in the order still counts.
    const after = cursor ? (rows.find((r) => r.id === cursor) ?? (await this.prisma.application.findFirst({ where: { id: cursor, userId: where.userId }, select }))) : null;
    if (cursor && !after) return [];
    const compare = byPlaceThenScore(home);
    const order = (a: (typeof rows)[number], b: (typeof rows)[number]) => compare(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return rows
      .filter((r) => !after || order(r, after) > 0)
      .sort(order)
      .slice(0, take)
      .map((r) => r.id);
  }

  /** When company sites were last read, and how many matches were posted in the last 24 hours. */
  async freshness(userId: string) {
    const allowed = await onlySponsoredAbroad(this.prisma, userId);
    const [sync, newToday] = await Promise.all([
      this.prisma.scheduledJob.findUnique({ where: { name: 'discovery-sync' } }),
      this.prisma.application.count({
        where: { userId, archivedAt: null, status: 'matched', matchScore: { gte: 0 }, job: { isActive: true, postedAt: { gte: new Date(Date.now() - DAY) }, ...allowed } },
      }),
    ]);
    return { lastCheckedAt: sync?.ok ? sync.finishedAt : null, checking: !!sync && !sync.finishedAt && Date.now() - sync.startedAt.getTime() < 3600_000, newToday };
  }

  /** matched -> skipped, own applications only. Never touches any other status. */
  async skip(userId: string, applicationId: string) {
    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: AppStatus.MATCHED },
      data: skippedUpdate('skipped_by_user'),
    });
    if (res.count === 0) {
      const exists = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { status: true } });
      if (!exists) throw new NotFoundException('Application not found');
      throw new ConflictException(`Only matched jobs can be skipped (current status: ${exists.status})`);
    }
    return { id: applicationId, status: 'skipped' };
  }

  /**
   * User clicked "Apply" on one job. ApplicationsService.enqueueApply checks ownership and status. A job that breaks one
   * of the user's own rules is refused once with the reason, and goes ahead when they say so.
   */
  async apply(userId: string, applicationId: string, anyway = false) {
    if (!anyway) {
      const concern = (await this.concerns(userId, [applicationId])).get(applicationId);
      if (concern) throw new ConflictException({ message: concern.message, code: 'apply_rule' });
    }
    return this.applications.enqueueApply(applicationId, userId, { userInitiated: true, anyway });
  }

  /** Apply to several jobs under the rules autopilot follows. What breaks one is left out and reported, not applied to. */
  async applyMany(userId: string, applicationIds: string[], anyway = false): Promise<ApplyManyDto> {
    const ids = [...new Set(applicationIds)];
    const concerns = anyway ? new Map<string, Concern>() : await this.concerns(userId, ids);
    const result: ApplyManyDto = { started: 0, leftOut: [], failed: 0 };
    for (const id of ids) {
      const concern = concerns.get(id);
      if (concern) {
        result.leftOut.push({ applicationId: id, ...concern });
        continue;
      }
      try {
        await this.applications.enqueueApply(id, userId, { userInitiated: true, anyway });
        result.started++;
      } catch (err) {
        if (!(err instanceof ConflictException || err instanceof NotFoundException)) throw err;
        result.failed++;
      }
    }
    return result;
  }

  /** Counts of indexed jobs grouped by source/platform for the /jobs Sources tab. */
  async sources() {
    const ATS = new Set(['greenhouse', 'ashby', 'lever', 'smartrecruiters', 'workable', 'workday', 'icims']);
    const FEED = new Set(['himalayas', 'jobicy', 'remoteok', 'platsbanken', 'remotive', 'weworkremotely', 'arbeitnow', 'recruitee', 'personio']);
    const CONNECTOR = new Set(['usajobs', 'adzuna', 'themuse']);
    const EXT = new Set(['linkedin', 'instahyre', 'naukri', 'foundit']);
    const kindOf = (p: string): 'ats' | 'feed' | 'extension' | 'connector' =>
      ATS.has(p) ? 'ats' : FEED.has(p) ? 'feed' : CONNECTOR.has(p) ? 'connector' : EXT.has(p) ? 'extension' : 'ats';

    const [totals, actives] = await Promise.all([
      this.prisma.jobListing.groupBy({
        by: ['platform'],
        where: { platform: { not: POST_PLATFORM } },
        _count: { _all: true },
        _max: { scrapedAt: true },
      }),
      this.prisma.jobListing.groupBy({
        by: ['platform'],
        where: { isActive: true, platform: { not: POST_PLATFORM } },
        _count: { _all: true },
      }),
    ]);
    const activeMap = new Map(actives.map((a) => [a.platform, a._count._all]));
    return totals
      .map((t) => ({
        platform: t.platform,
        kind: kindOf(t.platform),
        total: t._count._all,
        active: activeMap.get(t.platform) ?? 0,
        lastSyncedAt: t._max.scrapedAt ?? null,
      }))
      .sort((a, b) => b.active - a.active || b.total - a.total || a.platform.localeCompare(b.platform));
  }

  /** The rule this one application breaks, if any. */
  async concern(userId: string, applicationId: string): Promise<Concern | null> {
    return (await this.concerns(userId, [applicationId])).get(applicationId) ?? null;
  }

  private async concerns(userId: string, ids: string[]) {
    return applyConcerns(this.prisma, userId, ids, await this.personal.sponsorshipCheck(userId));
  }
}
