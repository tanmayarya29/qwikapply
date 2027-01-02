import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { MANUAL_APPLY_SOURCES } from '../../common/manual-apply';
import { homeOf, onlySponsoredAbroad } from '../jobs/only-sponsored';
import { toRemote, toVisa } from '../jobs/who-can-apply';
import { CHOSEN_ANYWAY, companyTaken, sentForSameJob } from '../jobs/same-job';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../websockets/events.gateway';
import { ResumeTailorAgent } from '../agents/specialized/resume-tailor.agent';
import { QUEUE_NAMES, ApplyJobData } from '../queue/queue.constants';
import { runBudgetMs } from '../agents/core/hitl';
import { Cron, CronExpression } from '@nestjs/schedule';
import { StorageService } from '../storage/storage.service';
import { screenshotPrefix } from '../storage/storage-keys';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { AppState } from '../agents/core/state-machine';
import { startOfLocalDay } from '../automation/autopilot-counters';
import { buildTerminalUpdate, SUBMIT_REJECTED, SUBMIT_UNCONFIRMED } from '../automation/run-outcome';

/** Parks whose double-submit marker a user-initiated "apply now" may override (as an explicit force). */
const USER_FORCEABLE_PARKS = [SUBMIT_REJECTED, SUBMIT_UNCONFIRMED];

/** lastError set on a matched row the user removed, so undo can restore it. */
const ARCHIVED_BY_USER = 'archived_by_user';

export const APPLICATION_INCLUDE = {
  job: { include: { company: true } },
  // Only what the UI needs: never ship the parsed resume body.
  resume: { select: { id: true, name: true, type: true, atsScore: true } },
  _count: { select: { inboxItems: { where: { status: 'open' as const } } } },
};

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Flattens the Prisma include into the public ApplicationDto shape. With the user's own country, also what is known about a visa. */
export function shapeApplication<T extends { _count?: { inboxItems: number }; job: any }>(row: T, home?: string[]) {
  const { _count, ...rest } = row;
  return {
    ...rest,
    job: { ...row.job, requirements: asStringArray(row.job?.requirements), ...(home ? { visa: toVisa(row.job, home), remote: toRemote(row.job, home) } : {}) },
    openInboxItems: _count?.inboxItems ?? 0,
  };
}
import {
  APPLIED_STATUSES,
  IN_PROGRESS_STATUSES,
  NEEDS_INPUT_STATUSES,
  NO_REAPPLY_STATUSES,
  MANUAL_STATUSES,
  RUN_OWNED_STATUSES,
  SKIPPED_STATUS,
  appliedAtBackfill,
  isUnconfirmed,
  skippedUpdate,
  AppStatus,
} from './statuses';
import { LIVE_JOB_STATES, selectStaleRuns, staleRunWhere } from './stale-run';

export {
  APPLIED_STATUSES,
  IN_PROGRESS_STATUSES,
  NEEDS_INPUT_STATUSES,
  NO_REAPPLY_STATUSES,
  MANUAL_STATUSES,
};

@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
    private readonly resumeTailor: ResumeTailorAgent,
    @InjectQueue(QUEUE_NAMES.APPLY) private readonly applyQueue: Queue,
    private readonly ephemeral: EphemeralStoreService,
    private readonly storage: StorageService,
  ) {}

  /**
   * THE single entry point for starting an apply run (controller, crons, scraper).
   * - loads the application scoped to the user
   * - refuses already-applied statuses and runs that are already in progress
   * - sets status 'queued' (optimistically, so concurrent callers cannot both enqueue)
   * - enqueues with jobId = applicationId, so BullMQ itself dedupes
   * `userInitiated` marks an explicit user action ("apply now"): it skips the autopilot approval gate.
   */
  async enqueueApply(
    applicationId: string,
    userId: string,
    opts: { incrementRetry?: boolean; force?: boolean; userInitiated?: boolean; anyway?: boolean } = {},
  ): Promise<{ jobId: string; platform: string }> {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      include: { job: true },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (app.archivedAt) throw new ConflictException('Application was removed; restore it first');
    const feed = MANUAL_APPLY_SOURCES[app.job.platform];
    if (feed) throw new ConflictException(`This job came from ${feed}. Open the posting and apply there.`);

    // An explicit user "apply now" on a row parked as submit_rejected / submit_unconfirmed is a deliberate
    // override of the double-submit marker (the user has seen the Inbox item and may have verified on the site).
    // Any other user-initiated path, and every system-initiated one, still needs an explicit `force`.
    if (
      opts.userInitiated &&
      !opts.force &&
      app.submitAttemptedAt &&
      app.status === 'needs_input' &&
      app.lastError &&
      USER_FORCEABLE_PARKS.includes(app.lastError)
    ) {
      opts = { ...opts, force: true };
    }

    if (NO_REAPPLY_STATUSES.includes(app.status)) {
      throw new ConflictException(`Application already ${app.status}`);
    }

    // A skipped application (rejected by the user / filtered by policy) never runs again on its own.
    if (app.status === SKIPPED_STATUS && !opts.userInitiated) {
      throw new ConflictException('Application was skipped');
    }

    // The final submit click was recorded but never confirmed: re-running could double-submit.
    if (app.submitAttemptedAt && !opts.force) {
      throw new ConflictException(
        'A submit was already attempted for this application and may already have gone through. ' +
          'Please verify on the job site before retrying.',
      );
    }

    // Some companies list one role twice, for example under Bangalore and under Bengaluru.
    if (!opts.anyway && (await sentForSameJob(this.prisma, userId, applicationId, app.job))) {
      throw new ConflictException('You already applied for this role. The company lists it more than once.');
    }

    if (!opts.userInitiated && !opts.anyway && (await companyTaken(this.prisma, userId, applicationId, app.job.companyId))) {
      throw new ConflictException('Another application at this company is running or was sent recently');
    }

    // Is a run live? A BullMQ job with this id that is still waiting/active, or a very recent claim.
    const existing = await this.applyQueue.getJob(applicationId);
    if (existing) {
      const state = await existing.getState();
      if (LIVE_JOB_STATES.includes(state)) {
        throw new ConflictException('An application run is already in progress');
      }
      // Finished/failed jobs are retained (removeOnComplete/Fail); the same jobId would be
      // silently ignored by BullMQ, so drop the old record first.
      await existing.remove().catch((err: any) =>
        this.logger.warn(`Could not remove old job ${applicationId}: ${err.message}`),
      );
    } else if (
      app.status === 'applying' &&
      Date.now() - app.updatedAt.getTime() < runBudgetMs() + 5 * 60_000
    ) {
      throw new ConflictException('An application run is already in progress');
    }

    // Optimistic claim on the status we just read.
    const claimed = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: app.status },
      data: {
        status: AppStatus.QUEUED,
        nextRetryAt: null,
        ...(opts.incrementRetry ? { retryCount: { increment: 1 } } : {}),
      },
    });
    if (claimed.count === 0) {
      throw new ConflictException('Application changed while queueing; try again');
    }

    const data: ApplyJobData = {
      applicationId,
      userId,
      platform: app.job.platform,
      ...(opts.force ? { force: true } : {}),
      ...(opts.userInitiated ? { userInitiated: true } : {}),
    };
    try {
      const job = await this.applyQueue.add('apply', data, {
        jobId: applicationId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
      await this.prisma.applicationTimeline
        .create({ data: { applicationId, status: 'QUEUED', automated: !opts.userInitiated, ...(opts.anyway ? { details: CHOSEN_ANYWAY } : {}) } })
        .catch((err: any) => this.logger.warn(`Could not record queueing of ${applicationId}: ${err.message}`));
      return { jobId: String(job.id ?? applicationId), platform: app.job.platform };
    } catch (err) {
      await this.prisma.application
        .updateMany({ where: { id: applicationId, status: AppStatus.QUEUED }, data: { status: app.status } })
        .catch(() => {});
      throw err;
    }
  }

  /**
   * Cron: recover runs whose worker died. Rows stuck in applying/queued past the run budget
   * (+ grace) with no live BullMQ job become failed(stale_run), or needs_input(submit_unconfirmed)
   * when the final submit click had been recorded.
   */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweepStaleRuns(): Promise<number> {
    return (await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'sweep-stale-runs', 9 * 60, () => this.runStaleSweep(new Date()))) ?? 0;
  }

  async runStaleSweep(now: Date): Promise<number> {
    const budget = runBudgetMs();
    const rows = await this.prisma.application.findMany({
      where: staleRunWhere(now, budget),
      select: { id: true, status: true, updatedAt: true, submitAttemptedAt: true },
      take: 100,
    });
    if (rows.length === 0) return 0;

    const jobStates: Record<string, string | null> = {};
    for (const row of rows) {
      try {
        const job = await this.applyQueue.getJob(row.id);
        jobStates[row.id] = job ? await job.getState() : null;
      } catch (err: any) {
        // Cannot tell whether it is live: be safe and treat as live.
        this.logger.warn(`Could not read job ${row.id}: ${err.message}`);
        jobStates[row.id] = LIVE_JOB_STATES[0];
      }
    }

    let swept = 0;
    for (const action of selectStaleRuns(rows, jobStates, now, budget)) {
      const where = { id: action.id, ...staleRunWhere(now, budget) };
      const res = await this.prisma.application.updateMany({
        where,
        data: buildTerminalUpdate(action.outcome, action.state, now),
      });
      if (res.count === 0) continue;
      swept++;
      const reason = 'reason' in action.outcome ? action.outcome.reason : 'unknown';
      this.logger.warn(`Swept stale run ${action.id} -> ${action.outcome.kind} (${reason})`);
      await this.prisma.applicationTimeline
        .create({
          data: {
            applicationId: action.id,
            status: action.outcome.kind === 'failed' ? 'FAILED' : 'NEEDS_INPUT',
            details: JSON.stringify({ reason, source: 'stale_run_sweeper' }),
            automated: true,
          },
        })
        .catch((err: any) => this.logger.warn(`Sweeper timeline write failed: ${err.message}`));
    }
    return swept;
  }

  async getStats(userId: string) {
    const apps = await this.prisma.application.findMany({
      where: { userId, archivedAt: null },
      select: { status: true, appliedAt: true, submitAttemptedAt: true, lastError: true },
    });

    const stats = {
      applied: 0,
      inProgress: 0,
      needsInput: 0,
      unconfirmed: 0,
      inReview: 0,
      interviews: 0,
      offers: 0,
      todayApplied: 0,
      queueSize: 0, // Mock for now, would connect to BullMQ
    };

    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { timezone: true } });
    const today = startOfLocalDay(new Date(), settings?.timezone ?? 'UTC');

    for (const app of apps) {
      if (APPLIED_STATUSES.includes(app.status) && app.appliedAt !== null) stats.applied++;
      if (IN_PROGRESS_STATUSES.includes(app.status)) stats.inProgress++;
      if (isUnconfirmed(app)) stats.unconfirmed++;
      else if (NEEDS_INPUT_STATUSES.includes(app.status)) stats.needsInput++;
      if (app.status === 'screening') stats.inReview++;
      if (app.status === 'interviewing') stats.interviews++;
      if (app.status === 'offered') stats.offers++;
    }

    const todayApps = await this.prisma.application.count({
      where: {
        userId,
        archivedAt: null,
        status: { in: APPLIED_STATUSES },
        appliedAt: { not: null, gte: today },
      },
    });
    stats.todayApplied = todayApps;

    return stats;
  }

  async getAnalytics(userId: string) {
    const apps = await this.prisma.application.findMany({
      where: { userId },
      include: { job: true, resume: true }
    });

    const matched = await this.prisma.jobListing.count(); // Approximate match total
    let applied = 0, screening = 0, interview = 0, offer = 0;
    
    const platforms: Record<string, { applied: number, responses: number }> = {};
    const resumes: Record<string, number> = {};
    
    let totalResponseDays = 0;
    let responseCount = 0;

    apps.forEach(app => {
      // Funnel metrics
      if (APPLIED_STATUSES.includes(app.status)) applied++;
      if (['screening', 'interviewing', 'offered', 'rejected'].includes(app.status)) screening++;
      if (['interviewing', 'offered'].includes(app.status)) interview++;
      if (app.status === 'offered') offer++;

      // Platform metrics
      if (APPLIED_STATUSES.includes(app.status) || app.status === 'screening') {
        const plat = app.job?.platform || 'Direct';
        if (!platforms[plat]) platforms[plat] = { applied: 0, responses: 0 };
        platforms[plat].applied++;
        
        if (['screening', 'interviewing', 'offered', 'rejected'].includes(app.status)) {
          platforms[plat].responses++;
          
          // Estimate response time (updatedAt - appliedAt)
          if (app.appliedAt && app.updatedAt) {
            const days = (app.updatedAt.getTime() - app.appliedAt.getTime()) / (1000 * 3600 * 24);
            if (days >= 0 && days < 100) { // filter bad data
              totalResponseDays += days;
              responseCount++;
            }
          }
        }

        // Resume metrics
        if (app.resume?.name) {
          resumes[app.resume.name] = (resumes[app.resume.name] || 0) + 1;
        }
      }
    });

    // Funnel construction
    const totalMatched = Math.max(matched, apps.length, applied);
    const funnel = [
      { stage: 'Matched', count: totalMatched, pct: 100 },
      { stage: 'Applied', count: applied, pct: totalMatched > 0 ? Number(((applied / totalMatched) * 100).toFixed(1)) : 0 },
      { stage: 'Screening', count: screening, pct: applied > 0 ? Number(((screening / applied) * 100).toFixed(1)) : 0 },
      { stage: 'Interview', count: interview, pct: applied > 0 ? Number(((interview / applied) * 100).toFixed(1)) : 0 },
      { stage: 'Offer', count: offer, pct: applied > 0 ? Number(((offer / applied) * 100).toFixed(1)) : 0 },
    ];

    // Platform stats
    const platformStats = Object.entries(platforms).map(([name, stats]) => ({
      name,
      applied: stats.applied,
      responses: stats.responses,
      rate: stats.applied > 0 ? Number(((stats.responses / stats.applied) * 100).toFixed(1)) : 0
    })).sort((a, b) => b.rate - a.rate);

    // Summaries
    const globalResponseRate = applied > 0 ? ((screening / applied) * 100).toFixed(1) : '0';
    const avgResponse = responseCount > 0 ? (totalResponseDays / responseCount).toFixed(1) : '—';
    const bestPlatform = platformStats.length > 0 ? platformStats[0].name : '—';
    
    let topResume = '—';
    let maxUsage = 0;
    Object.entries(resumes).forEach(([name, count]) => {
      if (count > maxUsage) { maxUsage = count; topResume = name; }
    });

    return {
      funnel,
      platformStats,
      responseRate: `${globalResponseRate}%`,
      avgResponse: avgResponse === '—' ? '—' : `${avgResponse} days`,
      bestPlatform,
      topResume
    };
  }

  async getRecentActivity(userId: string, limit: number) {
    return this.prisma.automationLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async getApplications(userId: string, status?: string) {
    const [allowed, home] = await Promise.all([onlySponsoredAbroad(this.prisma, userId), homeOf(this.prisma, userId)]);
    const rows = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        ...(status ? { status } : {}),
        // Only jobs nothing was done with yet: what was started or sent stays in the list.
        ...(allowed ? { OR: [{ status: { not: AppStatus.MATCHED } }, { job: { is: allowed } }] } : {}),
      },
      include: APPLICATION_INCLUDE,
      orderBy: {
        createdAt: 'desc',
      },
    });
    return rows.map((r) => shapeApplication(r, home));
  }

  async getApplication(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
      include: {
        ...APPLICATION_INCLUDE,
        timeline: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!app) throw new NotFoundException('Application not found');
    return shapeApplication(app, await homeOf(this.prisma, userId));
  }

  /**
   * Remove (hide) or restore applications. Rows are kept so the job is not matched again.
   * Runs in progress cannot be removed. A removed "matched" row is parked as skipped (so autopilot
   * never applies to it) and restored to matched on undo.
   */
  async setArchived(userId: string, ids: string[], archived: boolean) {
    const rows = await this.prisma.application.findMany({
      where: { userId, id: { in: ids } },
      select: { id: true, status: true, lastError: true },
    });
    const results: { id: string; success: boolean; error?: string }[] = [];
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      if (!row) {
        results.push({ id, success: false, error: 'Application not found' });
        continue;
      }
      if (archived && RUN_OWNED_STATUSES.includes(row.status)) {
        results.push({ id, success: false, error: 'Application is in progress; wait for the run to finish' });
        continue;
      }
      let data: Record<string, unknown>;
      if (archived) {
        data = {
          archivedAt: new Date(),
          ...(row.status === AppStatus.MATCHED ? skippedUpdate(ARCHIVED_BY_USER) : {}),
        };
      } else {
        data = {
          archivedAt: null,
          ...(row.status === SKIPPED_STATUS && row.lastError === ARCHIVED_BY_USER
            ? { status: AppStatus.MATCHED, stateMachineState: AppState.IDLE, lastError: null }
            : {}),
        };
      }
      await this.prisma.application.update({ where: { id }, data });
      results.push({ id, success: true });
    }
    const ok = results.filter((r) => r.success).map((r) => r.id);
    if (ok.length) this.events.sendToUser(userId, 'applicationDeleted', { ids: ok });
    return { success: true, processed: ids.length, results };
  }

  /**
   * Manual status change by the user. Only post-apply outcomes are allowed; run states
   * (queued/applying/needs_input/failed/submitted) belong to the orchestrator, and
   * stateMachineState is never touched here.
   */
  async updateStatus(userId: string, id: string, status: string) {
    if (!MANUAL_STATUSES.includes(status)) {
      throw new BadRequestException(`Status must be one of: ${MANUAL_STATUSES.join(', ')}`);
    }
    const app = await this.prisma.application.findFirst({ where: { id, userId } });
    if (!app) throw new NotFoundException('Application not found');
    if (RUN_OWNED_STATUSES.includes(app.status)) {
      throw new ConflictException(`Application is ${app.status}; wait for the run to finish`);
    }

    const updated = await this.prisma.application.update({
      where: { id },
      data: {
        status,
        // "I've applied" counts from now.
        ...appliedAtBackfill(status === 'submitted' ? status : app.status, app.appliedAt),
      },
      include: APPLICATION_INCLUDE,
    });

    // Add to timeline
    await this.prisma.applicationTimeline.create({
      data: {
        applicationId: id,
        status,
        details: JSON.stringify({ reason: 'Manual status update via Kanban' }),
      },
    });

    // Add activity log
    await this.prisma.automationLog.create({
      data: {
        userId,
        agent: 'System',
        action: 'kanban_move',
        status: 'success',
        details: JSON.stringify({ message: `Moved ${updated.job.title} to ${status}` }),
      },
    });

    // Broadcast WebSocket event
    this.events.sendToUser(userId, 'applicationUpdated', shapeApplication(updated));

    return shapeApplication(updated);
  }

  async getTimeline(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
    });
    if (!app) throw new NotFoundException('Application not found');

    return this.prisma.applicationTimeline.findMany({
      where: { applicationId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Failure screenshots of an application (newest first) with short-lived download links. */
  async getScreenshots(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({ where: { id, userId }, select: { id: true } });
    if (!app) throw new NotFoundException('Application not found');
    const objects = await this.storage.listObjects(screenshotPrefix(userId, id));
    const newest = objects.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime()).slice(0, 20);
    return Promise.all(
      newest.map(async (o) => ({ key: o.name, takenAt: o.lastModified, url: await this.storage.getPresignedUrl(o.name, 600) })),
    );
  }

  async deleteApplication(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({ where: { id, userId } });
    if (!app) throw new NotFoundException('Application not found');

    await this.prisma.application.delete({ where: { id } });
    
    // Also delete the fetched job if it's no longer linked to any applications
    try {
      const otherApps = await this.prisma.application.count({ where: { jobId: app.jobId } });
      if (otherApps === 0) {
        await this.prisma.jobListing.delete({ where: { id: app.jobId } });
        this.logger.log(`Deleted orphaned job ${app.jobId}`);
      }
    } catch (err) {
      this.logger.warn(`Failed to delete orphaned job: ${err}`);
    }
    
    // Broadcast WebSocket event (or just rely on the REST call response to refresh)
    this.events.sendToUser(userId, 'applicationDeleted', { id });
    
    return { success: true };
  }

  async bulkDeleteApplications(userId: string, ids: string[]) {
    const results = [];
    for (const id of ids) {
      try {
        await this.deleteApplication(userId, id);
        results.push({ id, success: true });
      } catch (err: any) {
        this.logger.warn(`Failed to bulk delete app ${id}: ${err.message}`);
        results.push({ id, success: false, error: err.message });
      }
    }
    return { success: true, processed: ids.length, results };
  }

  /** Builds a job-specific resume on demand. Returns what happened in plain terms (the UI shows `note`). */
  async tailorApplication(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
      include: { job: { include: { company: true } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (RUN_OWNED_STATUSES.includes(app.status)) {
      throw new ConflictException('Application is in progress; wait for the run to finish');
    }
    if (NO_REAPPLY_STATUSES.includes(app.status)) {
      throw new ConflictException('This application was already sent, so its resume can no longer change');
    }

    const tailorResult = await this.resumeTailor.tailorForJob(userId, app.jobId, app.job.description, 20);

    if (tailorResult.savedId) {
      // Link the resume. Tailoring outside a run does not touch the state machine.
      const updated = await this.prisma.application.update({
        where: { id },
        data: { resumeId: tailorResult.savedId },
        include: APPLICATION_INCLUDE,
      });
      const repairNote = tailorResult.repairNote ?? null;
      const note = ['Optimized resume version created on demand', repairNote].filter(Boolean).join('. ').replace(/\.\.$/, '.');
      await this.prisma.applicationTimeline.create({
        data: { applicationId: id, status: 'TAILORED', details: note },
      });
      this.events.sendToUser(userId, 'applicationUpdated', shapeApplication(updated));
      return {
        tailored: true,
        resumeId: tailorResult.savedId,
        atsScore: updated.resume?.atsScore ?? null,
        repairNote,
        note,
      };
    }

    let note = 'We could not improve your resume for this job. Your original resume will be used.';
    if (tailorResult.groundingViolations?.length) {
      note = `Tailored resume discarded because it added details not in your resume (${tailorResult.groundingViolations.slice(0, 3).join('; ')}). Your original resume will be used.`;
      await this.prisma.applicationTimeline.create({ data: { applicationId: id, status: 'TAILORED', details: note } });
    }
    return { tailored: false, resumeId: app.resumeId, atsScore: null, repairNote: null, note };
  }
}
