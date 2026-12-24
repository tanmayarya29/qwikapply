import { AppState } from '../agents/core/state-machine';
import { AppStatus } from './statuses';
import { RunOutcome, SUBMIT_UNCONFIRMED } from '../automation/run-outcome';

/** BullMQ job states that mean a run is still live. */
export const LIVE_JOB_STATES = ['active', 'waiting', 'delayed', 'prioritized', 'waiting-children'];

/** Slack on top of the run budget before a row is considered abandoned. */
export const STALE_GRACE_MS = 10 * 60_000;

export interface StaleRunRow {
  id: string;
  status: string;
  updatedAt: Date;
  submitAttemptedAt?: Date | null;
}

export function staleCutoff(now: Date, budgetMs: number): Date {
  return new Date(now.getTime() - (budgetMs + STALE_GRACE_MS));
}

/** Prisma `where` for rows the sweeper should consider. */
export function staleRunWhere(now: Date, budgetMs: number) {
  return {
    status: { in: [AppStatus.APPLYING, AppStatus.QUEUED] },
    updatedAt: { lt: staleCutoff(now, budgetMs) },
  };
}

/** True when an `applying` row has been untouched for longer than one run budget. */
export function isStaleApplying(
  row: Pick<StaleRunRow, 'status' | 'updatedAt'>,
  now: Date,
  budgetMs: number,
): boolean {
  return row.status === AppStatus.APPLYING && now.getTime() - row.updatedAt.getTime() > budgetMs;
}

export interface StaleRunAction {
  id: string;
  state: AppState;
  outcome: RunOutcome;
}

/**
 * Pure selection for the stale-run sweeper. `jobStates` maps applicationId -> BullMQ job state
 * (null/undefined when there is no job). Rows with a live job are left alone. A row whose submit
 * click was recorded is parked as needs_input/submit_unconfirmed; everything else fails as stale_run.
 */
export function selectStaleRuns(
  rows: StaleRunRow[],
  jobStates: Record<string, string | null | undefined>,
  now: Date,
  budgetMs: number,
): StaleRunAction[] {
  const cutoff = staleCutoff(now, budgetMs).getTime();
  const actions: StaleRunAction[] = [];
  for (const row of rows) {
    if (row.status !== 'applying' && row.status !== 'queued') continue;
    if (row.updatedAt.getTime() >= cutoff) continue;
    const jobState = jobStates[row.id];
    if (jobState && LIVE_JOB_STATES.includes(jobState)) continue;
    if (row.submitAttemptedAt) {
      actions.push({
        id: row.id,
        state: AppState.NEEDS_INPUT,
        outcome: { kind: 'needs_input', reason: SUBMIT_UNCONFIRMED },
      });
    } else {
      actions.push({ id: row.id, state: AppState.FAILED, outcome: { kind: 'failed', reason: 'stale_run' } });
    }
  }
  return actions;
}
