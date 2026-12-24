import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SearchService } from '../search/search.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationsService } from '../applications/applications.service';
import { FeedQueryDto } from './dto/jobs.dto';
import { AppStatus, skippedUpdate } from '../applications/statuses';

const DEFAULT_LIMIT = 20;
const DAY = 86_400_000;
const WINDOW = { day: DAY, week: 7 * DAY };

@Injectable()
export class JobsService {
  constructor(
    private readonly searchService: SearchService,
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
  ) {}

  async searchJobs(query: string) {
    if (!query) return [];
    return this.searchService.searchJobs(query);
  }

  /**
   * The user's matched/skipped applications, best score first unless asked for the newest. Scores and reasons come from the
   * matching pipeline (MatchingService); nothing is computed here.
   */
  async feed(userId: string, q: FeedQueryDto = {}) {
    const limit = q.limit ?? DEFAULT_LIMIT;
    const rows = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        status: q.status ?? 'matched',
        // Also excludes legacy rows without a score (Postgres sorts NULLs first on desc).
        matchScore: { gte: q.minScore ?? 0 },
        // The company's own date. A posting without one is left out: we can't say it is new.
        ...(q.postedWithin ? { job: { isActive: true, postedAt: { gte: new Date(Date.now() - WINDOW[q.postedWithin]) } } } : {}),
      },
      orderBy: [
        ...(q.sort === 'newest' ? [{ job: { postedAt: { sort: 'desc', nulls: 'last' } as const } }] : []),
        { matchScore: 'desc' as const },
        { id: 'asc' as const },
      ],
      take: limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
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
            company: { select: { id: true, name: true, logoUrl: true } },
          },
        },
      },
    });
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((r) => ({
      ...r,
      job: { ...r.job, requirements: Array.isArray(r.job.requirements) ? r.job.requirements.filter((x): x is string => typeof x === 'string') : [] },
    }));
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  /** When company sites were last read, and how many matches were posted in the last 24 hours. */
  async freshness(userId: string) {
    const [sync, newToday] = await Promise.all([
      this.prisma.scheduledJob.findUnique({ where: { name: 'discovery-sync' } }),
      this.prisma.application.count({
        where: { userId, archivedAt: null, status: 'matched', matchScore: { gte: 0 }, job: { isActive: true, postedAt: { gte: new Date(Date.now() - DAY) } } },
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
   * User clicked "Apply" on a feed item. ApplicationsService.enqueueApply checks ownership and status.
   */
  apply(userId: string, applicationId: string) {
    return this.applications.enqueueApply(applicationId, userId, { userInitiated: true });
  }
}
