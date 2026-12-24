import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InboxService } from '../inbox/inbox.service';
import type { InboxResolvedEvent } from '../inbox/inbox.types';
import { ApplicationsService } from '../applications/applications.service';
import { applyConcerns } from '../jobs/apply-rules';
import { awaitsCountry } from '../jobs/only-sponsored';
import { choseAnyway } from '../jobs/same-job';
import { AppStatus, skippedUpdate } from '../applications/statuses';

/**
 * Closes the loop on parked runs: when the user resolves an Inbox item, the application may be re-enqueued.
 *  - rejected approval: marks the application skipped (never enqueued by the system again).
 *  - login / captcha acknowledgement: NO re-enqueue. A server run cannot log in or solve a captcha, so a re-run
 *    would only re-park and re-notify; the user re-runs via "apply now" (or the extension takes over).
 *  - approved approval on a row still 'matched': NOT enqueued here. The row stays matched and the autopilot
 *    scheduler's next tick applies it under the caps / active hours / cooldown (selectActions treats an approved
 *    item as satisfying the approval step).
 *  - approved approval on a parked (needs_input) row, or an answered question: enqueued as a system-initiated
 *    run, but ONLY while autopilot is not paused. When paused the row stays parked; the scheduler's resume step
 *    (AutopilotSchedulerService.resumeParked) picks it up once autopilot is unpaused, and the user can always
 *    use "apply now". The same goes for a job whose country is still unknown when they want sponsored jobs only, or that breaks
 *    their one-per-company or visa rule, unless they chose to apply anyway.
 */
@Injectable()
export class InboxResumeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboxResumeService.name);
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly inbox: InboxService,
    private readonly applications: ApplicationsService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.unsubscribe = this.inbox.onResolved((e) => this.handle(e));
  }

  onModuleDestroy() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async isPaused(userId: string): Promise<boolean> {
    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { paused: true } });
    return settings?.paused === true;
  }

  async handle(e: InboxResolvedEvent): Promise<void> {
    for (const applicationId of e.applicationIds) {
      try {
        if (e.kind === 'approval' && e.approved !== true) {
          await this.reject(e.userId, applicationId);
        } else if (e.kind === 'login' || e.kind === 'captcha') {
          this.logger.log(`Not re-enqueueing ${applicationId} after ${e.kind} item: the user re-runs it via "apply now"`);
        } else {
          if (e.kind === 'approval') {
            const row = await this.prisma.application.findFirst({
              where: { id: applicationId, userId: e.userId },
              select: { status: true },
            });
            if (row?.status === 'matched') {
              this.logger.log(`Approved ${applicationId} is still matched: leaving it for the next autopilot tick`);
              continue;
            }
          }
          if (await this.isPaused(e.userId)) {
            this.logger.log(`Autopilot is paused: leaving ${applicationId} parked after ${e.kind} item`);
            continue;
          }
          if (await awaitsCountry(this.prisma, e.userId, applicationId)) {
            this.logger.log(`The job's country is not known yet: leaving ${applicationId} parked for the scheduler`);
            continue;
          }
          const anyway = await choseAnyway(this.prisma, applicationId);
          if (!anyway && (await applyConcerns(this.prisma, e.userId, [applicationId])).has(applicationId)) {
            this.logger.log(`One of the user's rules holds ${applicationId} back: leaving it parked for the scheduler`);
            continue;
          }
          await this.applications.enqueueApply(applicationId, e.userId, { userInitiated: false, ...(anyway ? { anyway } : {}) });
        }
      } catch (err: any) {
        if (err instanceof ConflictException || err instanceof NotFoundException) {
          this.logger.log(`Not re-enqueueing ${applicationId} after inbox ${e.kind}: ${err.message}`);
        } else {
          this.logger.error(`Re-enqueue after inbox ${e.kind} failed for ${applicationId}: ${err?.message ?? err}`);
        }
      }
    }
  }

  private async reject(userId: string, applicationId: string) {
    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: { in: [AppStatus.NEEDS_INPUT, AppStatus.MATCHED] } },
      data: skippedUpdate('rejected_by_user'),
    });
    if (res.count > 0) {
      await this.prisma.applicationTimeline
        .create({
          data: { applicationId, status: 'SKIPPED', details: JSON.stringify({ reason: 'rejected_by_user' }), automated: false },
        })
        .catch(() => undefined);
    }
  }
}
