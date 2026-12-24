import { OnApplicationBootstrap, Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, Job } from 'bullmq';
import { withLogContext } from '../../common/logging/log-context';
import { runBudgetMs } from '../agents/core/hitl';
import { awaitsCountry, onlySponsoredAbroad } from '../jobs/only-sponsored';
import { AppStatus } from '../applications/statuses';
import { applyConcurrency, resolveControls } from '../autopilot/automation-controls';
import { LOGIN_WALLED_PLATFORMS } from '../extension/device-token';
import { PrismaService } from '../prisma/prisma.service';
import { QUEUE_NAMES, ApplyJobData } from '../queue/queue.constants';
import { OrchestratorService } from './orchestrator.service';

/** A job over its user's parallel limit goes back to the queue for roughly this long (jittered). */
export const PARALLEL_DELAY_MS = { min: 20_000, max: 40_000 };

/**
 * The single worker for the `apply` queue. The platform is carried in the job data.
 * `concurrency` is also re-applied at bootstrap because the decorator is evaluated before
 * ConfigModule has loaded `.env`.
 */
@Processor(QUEUE_NAMES.APPLY, { concurrency: applyConcurrency() })
export class AutomationProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(AutomationProcessor.name);

  /** Runs this process has claimed per user (set synchronously, so concurrent jobs of one user cannot both slip past the limit). */
  private readonly active = new Map<string, Set<string>>();

  constructor(
    private readonly orchestrator: OrchestratorService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  onApplicationBootstrap() {
    try {
      this.worker.concurrency = applyConcurrency();
      this.logger.log(`Apply worker concurrency: ${applyConcurrency()}`);
    } catch (err: any) {
      this.logger.warn(`Could not set apply worker concurrency: ${err.message}`);
    }
  }

  /** Every log line emitted during a run (here and in the orchestrator/runner) carries applicationId and jobId. */
  process(job: Job<ApplyJobData, any, string>, token?: string): Promise<any> {
    return withLogContext({ applicationId: job.data.applicationId, jobId: job.id }, () => this.run(job, token));
  }

  /** The user's own controls (settings are read per job, so changes apply without a restart). */
  private async controls(userId: string) {
    const row = await this.prisma.autopilotSettings.findUnique({ where: { userId } }).catch(() => null);
    return resolveControls(row as any);
  }

  /**
   * Puts the job back in the queue for a short while WITHOUT consuming a retry attempt (moveToDelayed + DelayedError:
   * the job is neither completed nor failed) and without touching the application's status. The worker slot is freed
   * immediately, so other users' jobs are never held up by one user's backlog.
   */
  private async delay(job: Job<ApplyJobData, any, string>, token: string | undefined, why: string): Promise<never> {
    const ms = Math.round(PARALLEL_DELAY_MS.min + Math.random() * (PARALLEL_DELAY_MS.max - PARALLEL_DELAY_MS.min));
    this.logger.log(`Job ${job.id}: ${why}; retrying in ${Math.round(ms / 1000)}s`);
    await job.moveToDelayed(Date.now() + ms, token);
    throw new DelayedError();
  }

  private async run(job: Job<ApplyJobData, any, string>, token?: string): Promise<any> {
    const { applicationId, platform, userId } = job.data;
    this.logger.log(`Processing apply job ${job.id} for app ${applicationId} (${platform})`);

    const controls = await this.controls(userId);

    // Server applying switched off: automatic runs do not start (manual "Apply now" is unaffected). Login-walled
    // platforms only park for the user's browser, so they pass.
    if (!controls.serverApplyEnabled && !job.data.userInitiated && !LOGIN_WALLED_PLATFORMS.includes(platform)) {
      await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: AppStatus.QUEUED }, data: { status: AppStatus.MATCHED } });
      this.logger.log(`Job ${job.id}: server applying is off for this user; not run`);
      return { status: 'skipped', reason: 'server_apply_disabled' };
    }

    // It could be abroad with no visa. The scheduler queues it again once the country is known.
    if (!job.data.userInitiated && (await awaitsCountry(this.prisma, userId, applicationId))) {
      await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: AppStatus.QUEUED }, data: { status: AppStatus.MATCHED } });
      this.logger.log(`Job ${job.id}: the job's country is not known yet; not run`);
      return { status: 'skipped', reason: 'country_unknown' };
    }

    // Queued before the user asked for sponsored jobs only. One they already answered questions for is theirs to finish.
    const allowed = job.data.userInitiated ? null : await onlySponsoredAbroad(this.prisma, userId);
    if (allowed && !(await this.prisma.application.count({ where: { id: applicationId, userId, job: { is: allowed } } }))) {
      const dropped = await this.prisma.application.updateMany({
        where: { id: applicationId, userId, status: AppStatus.QUEUED, inboxItems: { none: { status: 'answered' } } },
        data: { status: AppStatus.MATCHED },
      });
      if (dropped.count) {
        this.logger.log(`Job ${job.id}: abroad without a visa; not run`);
        return { status: 'skipped', reason: 'no_visa_sponsorship' };
      }
    }

    // Per-user parallelism (never above the global worker concurrency).
    const mine = this.active.get(userId) ?? new Set<string>();
    const others = [...mine].filter((id) => id !== applicationId);
    if (others.length >= controls.serverParallel) await this.delay(job, token, `user already has ${others.length} runs here (limit ${controls.serverParallel})`);
    mine.add(applicationId);
    this.active.set(userId, mine);
    try {
      // Runs of this user on other worker processes (status applying, recently touched, not claimed by this process).
      const foreign = await this.prisma.application.count({
        where: {
          userId,
          status: AppStatus.APPLYING,
          id: { notIn: [...mine] },
          updatedAt: { gt: new Date(Date.now() - runBudgetMs() - 5 * 60_000) },
        },
      });
      if (mine.size - 1 + foreign >= controls.serverParallel) {
        mine.delete(applicationId);
        await this.delay(job, token, `user already has ${mine.size + foreign} runs (limit ${controls.serverParallel})`);
      }
      return await this.execute(job);
    } finally {
      mine.delete(applicationId);
      if (mine.size === 0) this.active.delete(userId);
    }
  }

  private async execute(job: Job<ApplyJobData, any, string>): Promise<any> {
    const { applicationId } = job.data;
    try {
      const result = await this.orchestrator.applyToJob(applicationId, { force: job.data.force === true, userInitiated: job.data.userInitiated === true });
      this.logger.log(`Job ${job.id} completed with status: ${result.status}`);
      return result;
    } catch (error: any) {
      this.logger.error(`Job ${job.id} failed: ${error.message}`);
      throw error;
    }
  }
}
