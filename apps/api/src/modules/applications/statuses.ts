import { AppState } from '../agents/core/state-machine';

/**
 * Every Application.status value written by code. Application.status stays a plain string column
 * (its invariants are guarded by the state machine); use these constants instead of raw literals,
 * and prefer mapStateToStatus() when the value derives from a run state.
 */
export const AppStatus = {
  MATCHED: 'matched',
  QUEUED: 'queued',
  APPLYING: 'applying',
  NEEDS_INPUT: 'needs_input',
  SUBMITTED: 'submitted',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

/** Jobs LinkedIn showed the user that fit and wait for them on the company's site. Scored in the browser, so by rules: referrals may start for these too. */
export const KEPT_FROM_LINKEDIN = { status: AppStatus.NEEDS_INPUT, lastError: 'requires_extension', matchSource: 'rules', matchScore: { gte: 60 } };

/** Counted as "applied" in stats and analytics. */
export const APPLIED_STATUSES = ['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected'];
/** Counted as "in progress". */
export const IN_PROGRESS_STATUSES: string[] = [AppStatus.QUEUED, AppStatus.APPLYING];
/** Waits for the user, or went out without the site confirming it: see isUnconfirmed. */
export const NEEDS_INPUT_STATUSES: string[] = [AppStatus.NEEDS_INPUT];
/** The site turned the form down after Submit, so it did not go out. */
const SUBMIT_REJECTED = 'submit_rejected';
/** Submit was pressed and the site never confirmed it: probably sent, so it is not counted as "needs you". */
export const isUnconfirmed = (a: { status: string; submitAttemptedAt: Date | null; lastError: string | null }): boolean =>
  a.status === AppStatus.NEEDS_INPUT && !!a.submitAttemptedAt && a.lastError !== SUBMIT_REJECTED;
/** The applications that count as "needs you", as a database filter. */
export const WAITS_FOR_USER = { status: AppStatus.NEEDS_INPUT, OR: [{ submitAttemptedAt: null }, { lastError: SUBMIT_REJECTED }] };
/**
 * The user (or the autopilot policy) decided not to apply. Written directly (never via the FSM):
 * the machine's states describe runs, and a skipped application never has one. Only an explicit
 * user-initiated run may start from it.
 */
export const SKIPPED_STATUS = AppStatus.SKIPPED;
/**
 * The ONE write for marking an application skipped: status AND stateMachineState stay coherent
 * (mapStateToStatus(AppState.SKIPPED) === 'skipped'). Use it everywhere a row is set to skipped.
 */
export function skippedUpdate(reason?: string | null) {
  return {
    status: SKIPPED_STATUS,
    stateMachineState: AppState.SKIPPED,
    ...(reason !== undefined ? { lastError: reason, nextRetryAt: null } : {}),
  };
}
/** Why a match left the list: its post is older than the user wants to see. */
export const TOO_OLD = 'too_old';
/** A new apply run must never start from these. */
export const NO_REAPPLY_STATUSES = ['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected', 'withdrawn'];
/** The only statuses a user may set manually (post-apply outcomes). */
export const MANUAL_STATUSES = ['submitted', 'interviewing', 'offered', 'rejected', 'withdrawn'];
/** Statuses that can only be reached after a real submit, so `appliedAt` may be backfilled for them. */
export const POST_SUBMIT_STATUSES = ['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected'];
/** Statuses owned by a live run; a manual status change must not touch them. */
export const RUN_OWNED_STATUSES: string[] = [AppStatus.QUEUED, AppStatus.APPLYING];

/**
 * `appliedAt` backfill for a manual status change: only when the application's CURRENT status
 * proves it was submitted. A never-submitted app marked withdrawn/rejected gets no appliedAt.
 */
export function appliedAtBackfill(
  currentStatus: string,
  appliedAt: Date | null | undefined,
  now: Date = new Date(),
): { appliedAt: Date } | Record<string, never> {
  return !appliedAt && POST_SUBMIT_STATUSES.includes(currentStatus) ? { appliedAt: now } : {};
}
