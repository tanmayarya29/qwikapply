import { PolicyCounters, PolicySettings, evaluateCandidate } from '../autopilot/autopilot-policy';

/** A matched application the scheduler may act on. */
export interface ScheduleCandidate {
  applicationId: string;
  matchScore: number;
  matchSource: string;
  companyId: string;
  companyName: string;
  title: string;
  description: string;
  platform: string;
  /** Lower goes first whatever the score; see placeRank. */
  placeRank?: number;
  /** When the job was posted, if the site says so. */
  postedAt?: Date | null;
  /** The user said no to an approval request: leave it alone. */
  dismissed: boolean;
  /** An approval request is waiting for an answer: never ask twice. */
  approvalPending: boolean;
  /** AI is about to replace this rules-only score: wait for it rather than asking the user. */
  awaitingAi: boolean;
  /** The user already approved this application (it only needs to be enqueued). */
  approved: boolean;
}

export interface ScheduleAction {
  applicationId: string;
  decision: 'apply' | 'ask_approval' | 'skip';
  reason: string;
}

export interface ScheduleLimits {
  /** Max applications enqueued per tick per user (keeps pacing smooth). */
  maxApply: number;
  /** Max new approval requests per tick per user (keeps the Inbox from flooding). */
  maxApproval: number;
}

export const DEFAULT_SCHEDULE_LIMITS: ScheduleLimits = { maxApply: 5, maxApproval: 10 };

/** Companies read the first applications most closely, so jobs posted in the last week go before better matches that are older. */
export const FRESH_MS = 7 * 86_400_000;

/**
 * Pure selection for one user: the user's own country first, then new jobs, then best matches, the policy decides each candidate, and the daily
 * counters / company cooldown are advanced locally as applies are chosen so one tick can never exceed a
 * cap or hit the same company twice. Caller-supplied `counters` are not mutated.
 */
export function selectActions(
  settings: PolicySettings,
  candidates: ScheduleCandidate[],
  counters: PolicyCounters,
  lastAppliedByCompany: Record<string, Date>,
  now: Date,
  limits: ScheduleLimits = DEFAULT_SCHEDULE_LIMITS,
): ScheduleAction[] {
  const local: PolicyCounters = {
    appliedToday: counters.appliedToday,
    appliedTodayByPlatform: { ...counters.appliedTodayByPlatform },
  };
  const lastApplied = { ...lastAppliedByCompany };
  const actions: ScheduleAction[] = [];
  let applies = 0;
  let approvals = 0;

  const rank = (c: ScheduleCandidate) => c.placeRank ?? 0;
  const old = (c: ScheduleCandidate) => (c.postedAt && now.getTime() - c.postedAt.getTime() <= FRESH_MS ? 0 : 1);
  const ordered = [...candidates].sort((a, b) => rank(a) - rank(b) || old(a) - old(b) || b.matchScore - a.matchScore);
  // One application per company: a job at home that AI is about to score keeps the company's place from its jobs abroad.
  const heldForHome = new Set(settings.companyCooldownDays > 0 ? candidates.filter((c) => c.awaitingAi && !c.dismissed && rank(c) === 0).map((c) => c.companyId) : []);
  for (const c of ordered) {
    if (applies >= limits.maxApply) break;
    if (c.dismissed || c.awaitingAi) continue;
    if (rank(c) > 0 && heldForHome.has(c.companyId)) continue;

    const result = evaluateCandidate(
      settings,
      {
        matchScore: c.matchScore,
        matchSource: c.matchSource,
        companyName: c.companyName,
        companyId: c.companyId,
        title: c.title,
        description: c.description,
        platform: c.platform,
        lastAppliedToCompanyAt: lastApplied[c.companyId] ?? null,
      },
      local,
      now,
    );

    // The user already said yes: caps/cooldown/hours above still applied, only the approval step is satisfied.
    const decision = result.decision === 'ask_approval' && c.approved ? 'apply' : result.decision;

    if (decision === 'apply') {
      actions.push({ applicationId: c.applicationId, decision: 'apply', reason: result.reason });
      applies++;
      local.appliedToday++;
      local.appliedTodayByPlatform[c.platform] = (local.appliedTodayByPlatform[c.platform] ?? 0) + 1;
      lastApplied[c.companyId] = now;
    } else if (c.approvalPending) {
      continue; // the user has this one in front of them
    } else if (decision === 'ask_approval') {
      if (approvals >= limits.maxApproval) continue;
      approvals++;
      actions.push({ applicationId: c.applicationId, decision: 'ask_approval', reason: result.reason });
    } else if (decision === 'skip') {
      actions.push({ applicationId: c.applicationId, decision: 'skip', reason: result.reason });
    }
    // 'defer': leave it for a later tick.
  }
  return actions;
}
