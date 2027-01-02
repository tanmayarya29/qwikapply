import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { MANUAL_APPLY_PLATFORMS } from '../../common/manual-apply';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationsService } from '../applications/applications.service';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { checkEligibility } from '../../common/eligibility';
import { evaluateCandidate } from '../autopilot/autopilot-policy';
import { PlanService } from '../billing/plan.service';
import { LlmService } from '../llm/llm.service';
import { bumpCounters, loadPolicyCounters, startOfLocalDay } from './autopilot-counters';
import type { PolicyCounters, PolicySettings } from '../autopilot/autopilot-policy';
import { LOGIN_WALLED_PLATFORMS } from '../extension/device-token';
import type { PlacedJob } from '../personal-answers/abroad';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';
import type { Prisma } from '@prisma/client';
import { homeOf, sponsoredForAutopilot } from '../jobs/only-sponsored';
import { byPlaceThenScore, placeRank } from '../jobs/place-rank';
import { holdsCompany } from '../jobs/same-job';
import { hasNeedsYouRoom } from './needs-you-room';
import { ParkingService } from './parking.service';
import { ScheduleAction, ScheduleCandidate, selectActions } from './autopilot-selection';

export { startOfLocalDay };

/** How long a rules-only score waits for AI before the user is asked instead (a free AI plan can run out for the day). */
const AI_SCORE_WAIT_MS = 24 * 3600_000;

/** Forms of one company that may wait for the user before its other jobs are left alone: they mostly ask the same. */
const STUCK_PER_COMPANY = 2;

export interface TickSummary {
  users: number;
  applied: number;
  askedApproval: number;
  skipped: number;
}

/**
 * Autopilot: every 5 minutes, for each user with unpaused autopilot settings, choose what to do with their
 * matched applications (apply / ask approval / skip / wait) under their caps and hours. A Redis lock makes
 * the tick run once across instances. The selection itself is the pure `selectActions`.
 */
@Injectable()
export class AutopilotSchedulerService {
  private readonly logger = new Logger(AutopilotSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
    private readonly parking: ParkingService,
    private readonly ephemeral: EphemeralStoreService,
    @Optional() private readonly plans?: PlanService,
    @Optional() private readonly llm?: LlmService,
    @Optional() private readonly personal?: PersonalAnswersService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async tick(): Promise<void> {
    const s = await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'autopilot-tick', 4 * 60, () => this.runOnce(new Date()));
    if (s && (s.applied || s.askedApproval || s.skipped)) {
      this.logger.log(
        `Autopilot tick: ${s.users} users, ${s.applied} enqueued, ${s.askedApproval} approvals requested, ${s.skipped} skipped`,
      );
    }
  }

  async runOnce(now: Date): Promise<TickSummary> {
    const summary: TickSummary = { users: 0, applied: 0, askedApproval: 0, skipped: 0 };
    const all = await this.prisma.autopilotSettings.findMany({ where: { paused: false } });
    for (const settings of all) {
      summary.users++;
      try {
        const capped = this.plans ? { ...settings, dailyCap: await this.plans.clampDailyCap(settings.userId, settings.dailyCap) } : settings;
        const r = await this.processUser(capped as unknown as PolicySettings & { userId: string }, now);
        summary.applied += r.applied;
        summary.askedApproval += r.askedApproval;
        summary.skipped += r.skipped;
      } catch (err: any) {
        this.logger.error(`Autopilot failed for user ${settings.userId}: ${err.message}`);
      }
    }
    return summary;
  }

  /**
   * serverApplyEnabled=false: nothing is auto-queued for the server runner. Login-walled platforms (LinkedIn, ...)
   * still go through, since that run only parks them for the user's own browser; the extension owns their pacing.
   */
  private serverMayRun(settings: { serverApplyEnabled?: boolean }, platform: string): boolean {
    return settings.serverApplyEnabled !== false || LOGIN_WALLED_PLATFORMS.includes(platform);
  }

  private async processUser(settings: PolicySettings & { userId: string; serverApplyEnabled?: boolean }, now: Date) {
    const userId = settings.userId;
    // Left out here rather than deferred one by one: they can wait for weeks and would crowd out the jobs that can go now.
    const resting = await this.companiesOnHold(userId, settings.companyCooldownDays, now);
    // Forms already found to need the user come back only when there is room to hand them over.
    const room = await hasNeedsYouRoom(this.prisma, userId, settings, now);
    const waiting = [...resting, ...(await this.companiesWaitingForUser(userId, room))];
    const [allowed, home] = await Promise.all([sponsoredForAutopilot(this.prisma, userId), homeOf(this.prisma, userId)]);
    const allRows = await this.homeFirst(home, 500, (inPlace, take) => this.prisma.application.findMany({
      where: {
        ...inPlace,
        userId,
        archivedAt: null,
        status: AppStatus.MATCHED,
        matchScore: { not: null },
        submitAttemptedAt: null,
        ...(room ? {} : { needsYouCheckedAt: null }),
        // Exclude already-dismissed or open approval items in SQL so they never starve rows beyond the take window.
        inboxItems: { none: { kind: 'approval', status: { in: ['open', 'dismissed'] } } },
        job: { isActive: true, platform: { notIn: MANUAL_APPLY_PLATFORMS }, ...(waiting.length ? { companyId: { notIn: waiting } } : {}), ...allowed },
        OR: [{ matchSource: 'ai' }, { matchScore: { gte: settings.minMatchScore } }],
      },
      orderBy: { matchScore: 'desc' },
      take, // jobs abroad without a sponsor are left out below and must not crowd out the rest
      include: {
        job: { include: { company: true } },
        inboxItems: { where: { kind: 'approval' }, select: { status: true, response: true, resolvedAt: true } },
      },
    }));
    const summary = { applied: 0, askedApproval: 0, skipped: 0 };
    // They stay in the matches, and go when the post or an official list shows a sponsor.
    const noSponsor = (await this.personal?.sponsorshipCheck(userId)) ?? (() => false);
    const eligible = await this.dropIneligible(userId, allRows.filter((r) => this.serverMayRun(settings, r.job.platform) && !noSponsor(r.job)).slice(0, 100), summary);
    const counters = await this.loadCounters(userId, settings.timezone, now);
    summary.applied += await this.resumeParked(userId, settings, counters, now, noSponsor, !!allowed, resting, home);
    // A form just taken up again above uses its company's place.
    const rows = eligible.filter((r) => !resting.includes(r.job.companyId));
    if (rows.length === 0) return summary;
    const hasAi = !!(await this.llm?.isAvailableFor(userId).catch(() => false));

    const candidates: ScheduleCandidate[] = rows.map((r) => ({
      applicationId: r.id,
      matchScore: r.matchScore as number,
      matchSource: r.matchSource,
      companyId: r.job.companyId,
      companyName: r.job.company.name,
      title: r.job.title,
      description: r.job.description,
      platform: r.job.platform,
      placeRank: placeRank(r.job, home),
      postedAt: r.job.postedAt,
      dismissed: r.inboxItems.some((i) => i.status === 'dismissed'),
      approvalPending: r.inboxItems.some((i) => i.status === 'open'),
      // Use createdAt (not updatedAt) so periodic rules re-scoring cannot extend awaitingAi indefinitely.
      awaitingAi: hasAi && r.matchSource !== 'ai' && now.getTime() - (r.createdAt ?? r.updatedAt).getTime() < AI_SCORE_WAIT_MS,
      approved: r.inboxItems.some((i) => i.status === 'answered' && (i.response as any)?.approved === true),
    }));

    const lastApplied = await this.loadLastApplied(userId, [...new Set(candidates.map((c) => c.companyId))]);
    const actions = selectActions(settings, candidates, counters, lastApplied, now);

    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const a of actions) {
      const row = byId.get(a.applicationId)!;
      try {
        if (await this.act(userId, a, row)) {
          if (a.decision === 'apply') summary.applied++;
          else if (a.decision === 'ask_approval') summary.askedApproval++;
          else summary.skipped++;
        }
      } catch (err: any) {
        this.logger.warn(`Autopilot action ${a.decision} failed for ${a.applicationId}: ${err.message}`);
      }
    }
    return summary;
  }

  /**
   * Last check before anything is queued: a job whose posting asks for more experience than the user allows (or for
   * another graduating batch) becomes skipped / "not_eligible" instead of reaching a runner. Fail-open: a missing
   * preference row, an empty description or any error keeps the job.
   */
  private async dropIneligible<T extends { id: string; job: { title: string; description: string } }>(
    userId: string,
    rows: T[],
    summary: { skipped: number },
  ): Promise<T[]> {
    try {
      const prefs = await this.prisma.jobPreference?.findUnique({ where: { userId }, select: { maxYearsRequired: true, graduationYears: true } });
      const limits = { maxYearsRequired: prefs?.maxYearsRequired ?? null, graduationYears: prefs?.graduationYears ?? [] };
      if (limits.maxYearsRequired == null && !limits.graduationYears.length) return rows;
      const keep: T[] = [];
      for (const r of rows) {
        const verdict = checkEligibility(r.job, limits);
        if (verdict.eligible) {
          keep.push(r);
          continue;
        }
        const res = await this.prisma.application.updateMany({
          where: { id: r.id, userId, status: AppStatus.MATCHED },
          data: skippedUpdate('not_eligible'),
        });
        if (res.count > 0) {
          summary.skipped++;
          await this.prisma.applicationTimeline
            .create({ data: { applicationId: r.id, status: 'SKIPPED', details: `Skipped: ${verdict.reason ?? 'not eligible'}`, automated: true } })
            .catch(() => undefined);
        }
      }
      return keep;
    } catch (err) {
      this.logger.warn(`Eligibility check skipped for ${userId}: ${(err as Error).message}`);
      return rows;
    }
  }

  /**
   * Resume step (autopilot unpaused only; runOnce skips paused users). Parked runs whose Inbox item was resolved
   * while autopilot was paused (or whose immediate re-enqueue was skipped) are picked up here: status needs_input,
   * marker unset, no OPEN item, and an answered question / approved approval resolved AFTER the park
   * (resolvedAt > updatedAt). They pass through the same policy (hours, caps, cooldown, filters): 'apply' and
   * 'ask_approval' both mean "allowed to run now" (the submit gate still parks for approval at the submit step);
   * 'defer'/'skip' leave the row parked for a later tick. Counters advance locally. Chosen over a separate
   * "resume on unpause" hook because it is stateless and self-healing: any missed re-enqueue is retried every tick.
   */
  private async resumeParked(userId: string, settings: PolicySettings & { serverApplyEnabled?: boolean }, counters: PolicyCounters, now: Date, noSponsor: (job: PlacedJob) => boolean, needsCountry: boolean, resting: string[], home: string[]): Promise<number> {
    const rows = await this.homeFirst(home, 50, (inPlace, take) => this.prisma.application.findMany({
      where: {
        ...inPlace,
        userId,
        archivedAt: null,
        status: AppStatus.NEEDS_INPUT,
        submitAttemptedAt: null,
        matchScore: { not: null },
        job: { isActive: true, ...(needsCountry ? { countries: { isEmpty: false } } : {}) },
        inboxItems: { none: { status: 'open' }, some: { status: 'answered', kind: { in: ['question', 'approval'] } } },
      },
      orderBy: { matchScore: 'desc' },
      take,
      include: {
        job: { include: { company: true } },
        inboxItems: { select: { kind: true, status: true, response: true, resolvedAt: true } },
      },
    }));
    const lastApplied = await this.loadLastApplied(userId, [...new Set(rows.map((r) => r.job.companyId))]);
    let enqueued = 0;
    for (const r of rows) {
      if (enqueued >= 5) break;
      if (r.inboxItems.some((i) => i.status === 'open')) continue;
      const resolvedAfterPark = r.inboxItems.some(
        (i) =>
          i.status === 'answered' &&
          !!i.resolvedAt &&
          i.resolvedAt > r.updatedAt &&
          (i.kind === 'question' || (i.kind === 'approval' && (i.response as any)?.approved === true)),
      );
      if (!resolvedAfterPark) continue;
      if (!this.serverMayRun(settings, r.job.platform)) continue;
      if (noSponsor(r.job) || resting.includes(r.job.companyId)) {
        await this.standBy(r);
        continue;
      }
      const verdict = evaluateCandidate(
        settings,
        {
          matchScore: r.matchScore as number,
          matchSource: r.matchSource,
          companyName: r.job.company.name,
          companyId: r.job.companyId,
          title: r.job.title,
          description: r.job.description,
          platform: r.job.platform,
          lastAppliedToCompanyAt: lastApplied[r.job.companyId] ?? null,
        },
        counters,
        now,
      );
      if (verdict.decision !== 'apply' && verdict.decision !== 'ask_approval') {
        if (verdict.decision === 'skip') await this.standBy(r);
        continue;
      }
      try {
        await this.applications.enqueueApply(r.id, userId); // system-initiated
        bumpCounters(counters, r.job.platform);
        if (settings.companyCooldownDays > 0) resting.push(r.job.companyId);
        enqueued++;
      } catch (err: any) {
        if (err instanceof ConflictException || err instanceof NotFoundException) continue;
        this.logger.warn(`Autopilot resume of ${r.id} failed: ${err.message}`);
      }
    }
    return enqueued;
  }

  /** Reads jobs in the user's own country before any others, so that a limit never cuts those, and puts all in the order they are taken up. */
  private async homeFirst<T extends { matchScore: number | null; job: Parameters<typeof placeRank>[0] }>(
    home: string[],
    take: number,
    read: (inPlace: Prisma.ApplicationWhereInput, take: number) => Promise<T[]>,
  ): Promise<T[]> {
    if (!home.length) return read({}, take);
    const atHome: Prisma.ApplicationWhereInput = { job: { countries: { hasSome: home } } };
    const first = await read({ AND: [atHome] }, take);
    const rest = first.length < take ? await read({ NOT: [atHome] }, take - first.length) : [];
    return [...first, ...rest].sort(byPlaceThenScore(home));
  }

  /** Its questions are answered but one of the user's limits holds it back, so it no longer says that it needs the user. A yes given earlier still counts. */
  private async standBy(r: { id: string }): Promise<void> {
    await this.prisma.application.updateMany({
      where: { id: r.id, status: AppStatus.NEEDS_INPUT, submitAttemptedAt: null },
      data: { status: AppStatus.MATCHED, stateMachineState: 'IDLE', lastError: null, nextRetryAt: null },
    });
  }

  /** Applies one chosen action; returns false when it was a no-op (e.g. a concurrent enqueue). */
  private async act(userId: string, a: ScheduleAction, row: any): Promise<boolean> {
    switch (a.decision) {
      case 'apply':
        try {
          await this.applications.enqueueApply(a.applicationId, userId); // system-initiated
          // An earlier request for approval has nothing left to ask.
          if (row.inboxItems.some((i: { status: string }) => i.status === 'open')) {
            await this.prisma.inboxItem.updateMany({
              where: { userId, applicationId: a.applicationId, kind: 'approval', status: 'open' },
              data: { status: 'dismissed', resolvedAt: new Date(), response: { startedByAutopilot: true } },
            });
          }
          return true;
        } catch (err) {
          if (err instanceof ConflictException || err instanceof NotFoundException) {
            const msg = (err as Error).message ?? '';
            if (err instanceof ConflictException && /already applied|lists it more than once/i.test(msg)) {
              const res = await this.prisma.application.updateMany({
                where: { id: a.applicationId, userId, status: AppStatus.MATCHED },
                data: skippedUpdate('duplicate_role'),
              });
              if (res.count > 0) {
                await this.prisma.applicationTimeline
                  .create({
                    data: { applicationId: a.applicationId, status: 'SKIPPED', details: `Skipped: ${msg}`.slice(0, 300), automated: true },
                  })
                  .catch(() => undefined);
                this.logger.log(`Autopilot skipped duplicate ${a.applicationId}: ${msg}`);
                return false;
              }
            }
            this.logger.log(`Autopilot skipped enqueue of ${a.applicationId}: ${msg}`);
            return false;
          }
          throw err;
        }
      case 'ask_approval':
        // createApprovalItem dedupes on an open item; the next tick excludes it entirely.
        await this.parking.parkApproval(userId, row);
        return true;
      case 'skip': {
        const res = await this.prisma.application.updateMany({
          where: { id: a.applicationId, userId, status: AppStatus.MATCHED },
          data: skippedUpdate(a.reason.slice(0, 200)),
        });
        if (res.count === 0) return false;
        await this.prisma.applicationTimeline
          .create({
            data: { applicationId: a.applicationId, status: 'SKIPPED', details: JSON.stringify({ reason: a.reason, source: 'autopilot' }), automated: true },
          })
          .catch(() => undefined);
        return true;
      }
    }
  }

  /** Companies the user applied to within the cooldown, or that have an application running right now. Forms that stopped don't count. */
  private async companiesOnHold(userId: string, cooldownDays: number, now: Date): Promise<string[]> {
    if (!(cooldownDays > 0)) return [];
    const rows = await this.prisma.application.findMany({
      where: { userId, ...holdsCompany(cooldownDays, now) },
      select: { job: { select: { companyId: true } } },
    });
    return [...new Set(rows.map((r) => r.job.companyId))];
  }

  /**
   * Companies with several forms already stopped on a question to the user. An answer sends those forms on, not new ones.
   * While there is no room to hand forms over, the ones set aside for that reason count too.
   */
  private async companiesWaitingForUser(userId: string, room: boolean): Promise<string[]> {
    const rows = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        OR: [
          { status: AppStatus.NEEDS_INPUT, inboxItems: { some: { status: 'open', kind: { in: ['question', 'login'] } } } },
          ...(room ? [] : [{ status: AppStatus.MATCHED, needsYouCheckedAt: { not: null } }]),
        ],
      },
      select: { job: { select: { companyId: true } } },
    });
    const count = new Map<string, number>();
    for (const r of rows) count.set(r.job.companyId, (count.get(r.job.companyId) ?? 0) + 1);
    return [...count].filter(([, n]) => n >= STUCK_PER_COMPANY).map(([id]) => id);
  }

  private loadCounters(userId: string, timezone: string, now: Date): Promise<PolicyCounters> {
    return loadPolicyCounters(this.prisma, userId, timezone, now);
  }

  private async loadLastApplied(userId: string, companyIds: string[]): Promise<Record<string, Date>> {
    if (companyIds.length === 0) return {};
    const rows = await this.prisma.application.findMany({
      where: { userId, appliedAt: { not: null }, job: { companyId: { in: companyIds } } },
      select: { appliedAt: true, job: { select: { companyId: true } } },
    });
    const out: Record<string, Date> = {};
    for (const r of rows) {
      const at = r.appliedAt as Date;
      const cur = out[r.job.companyId];
      if (!cur || at > cur) out[r.job.companyId] = at;
    }
    return out;
  }
}
