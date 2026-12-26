import { AppState, mapStateToStatus } from '../agents/core/state-machine';
import type { PendingQuestion } from '../agents/specialized/form-filler.agent';

/**
 * Every apply run ends in exactly one of these outcomes, persisted together
 * (status + stateMachineState + appliedAt + lastError [+ nextRetryAt]).
 */
export type RunOutcome =
  | { kind: 'submitted' }
  /** Left alone on purpose, such as for terms the app never accepts for the user. */
  | { kind: 'skipped'; reason: string; details: string }
  | { kind: 'failed'; reason: string; nextRetryAt?: Date | null }
  | {
      kind: 'needs_input';
      reason: string;
      questions?: PendingQuestion[];
      /**
       * The final submit click provably did NOT go through (the site rejected it with validation errors, or a
       * captcha challenge blocked it). The terminal write clears `submitAttemptedAt` so the run can be retried,
       * and `finalizeOutcome` does not convert it to submit_unconfirmed.
       */
      submitNotSent?: boolean;
      /** An Inbox item for this park was already created (and the user notified); do not create another. */
      inboxCreated?: boolean;
    };

/** Thrown inside the run loop to end the run with a specific outcome. */
export class RunAbort extends Error {
  constructor(public readonly outcome: RunOutcome) {
    super(`run_abort:${outcome.kind}:${'reason' in outcome ? outcome.reason : ''}`);
  }
}

/** Short, single-line reason suitable for Application.lastError. */
export function shortReason(msg: unknown, max = 200): string {
  const text = (msg instanceof Error ? msg.message : String(msg ?? 'unknown')).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text || 'unknown';
}

export function outcomeToState(outcome: RunOutcome): AppState {
  switch (outcome.kind) {
    case 'submitted':
      return AppState.SUBMITTED;
    case 'needs_input':
      return AppState.NEEDS_INPUT;
    case 'skipped':
      return AppState.SKIPPED;
    default:
      return AppState.FAILED;
  }
}

/** The single DB update applied when a run ends. `status` always comes from mapStateToStatus. */
export function buildTerminalUpdate(outcome: RunOutcome, state: AppState, now: Date = new Date()) {
  return {
    stateMachineState: state,
    status: mapStateToStatus(state),
    ...(outcome.kind === 'submitted' ? { appliedAt: now } : {}),
    lastError: outcome.kind === 'submitted' ? null : outcome.reason,
    nextRetryAt: outcome.kind === 'failed' ? (outcome.nextRetryAt ?? null) : null,
    // A rejected submit never went out: clear the marker in the SAME write that parks the run.
    ...(outcome.kind === 'needs_input' && outcome.submitNotSent ? { submitAttemptedAt: null } : {}),
  };
}

/** lastError for a run whose final submit click was recorded but never confirmed. */
export const SUBMIT_UNCONFIRMED = 'submit_unconfirmed';
/** lastError for a run whose submit click was followed by field-level validation errors. Marker stays set. */
export const SUBMIT_REJECTED = 'submit_rejected';

/** Statuses a failed/needs_input write must never overwrite. */
export const SUBMITTED_FAMILY_STATUSES = ['submitted', 'applied', 'interviewing', 'offered', 'rejected'];

/**
 * A run that clicked the final submit button but ended without a confirmation must never be
 * recorded as `failed` (a retry could double-submit); it parks as needs_input/submit_unconfirmed.
 */
export function finalizeOutcome(outcome: RunOutcome, submitAttempted: boolean): RunOutcome {
  if (outcome.kind === 'submitted' || !submitAttempted) return outcome;
  // The site rejected the click (validation errors / captcha): it provably did not submit.
  if (outcome.kind === 'needs_input' && outcome.submitNotSent) return outcome;
  // Field-level validation errors after the click: parked as submit_rejected with the marker KEPT (we cannot
  // prove the POST never went out). Only an explicit forced user run may retry it.
  if (outcome.kind === 'needs_input' && outcome.reason === SUBMIT_REJECTED) return outcome;
  // Already parked as submit_unconfirmed (with its Inbox item): keep it, so no duplicate item is created.
  if (outcome.kind === 'needs_input' && outcome.reason === SUBMIT_UNCONFIRMED) return outcome;
  return { kind: 'needs_input', reason: SUBMIT_UNCONFIRMED };
}

/** Wait states a run cannot continue from once an iteration blew up. */
export function needsInputOutcomeForWaitState(state: AppState): RunOutcome | null {
  switch (state) {
    case AppState.CAPTCHA_WAITING:
      return { kind: 'needs_input', reason: 'captcha' };
    case AppState.OTP_WAITING:
      return { kind: 'needs_input', reason: 'otp' };
    case AppState.PAUSED_HITL:
      return { kind: 'needs_input', reason: 'human_input' };
    default:
      return null;
  }
}

/**
 * Prisma `where` for the terminal write. A submitted outcome always writes; failed/needs_input
 * can never downgrade a row that is already in the submitted family.
 */
export function terminalWriteWhere(applicationId: string, outcome: RunOutcome) {
  return outcome.kind === 'submitted'
    ? { id: applicationId }
    : { id: applicationId, status: { notIn: SUBMITTED_FAMILY_STATUSES } };
}
