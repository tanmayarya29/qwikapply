import { Logger } from '@nestjs/common';

/**
 * Application states. `mapStateToStatus` is the single place that turns a state into the
 * user-facing `Application.status` column.
 */
export enum AppState {
  IDLE = 'idle',
  MATCHED = 'matched',
  RESUME_TAILORED = 'resume_tailored',
  ACCOUNT_CHECKED = 'account_checked',
  FORM_FILLING = 'form_filling',
  OTP_WAITING = 'otp_waiting',
  CAPTCHA_WAITING = 'captcha_waiting',
  SUBMITTED = 'submitted',
  TRACKING = 'tracking',
  // Terminal states
  FAILED = 'failed',
  PAUSED_HITL = 'paused_hitl', // legacy: in-run human wait (no longer entered; kept for persisted rows)
  /** Parked: the run ended because it needs the user. A later run re-enters via `restart`. */
  NEEDS_INPUT = 'needs_input',
  /** The user / autopilot policy decided not to apply. Written directly (no run); only an explicit user run restarts it. */
  SKIPPED = 'skipped',
}

interface Transition {
  from: AppState;
  to: AppState;
  action: string;
  guard?: () => boolean;
}

/** States a run can park from. */
const PARKABLE: AppState[] = [
  AppState.FORM_FILLING,
  AppState.CAPTCHA_WAITING,
  AppState.OTP_WAITING,
  AppState.PAUSED_HITL,
];

/** States from which a fresh run may begin without a `restart`. */
export const RUN_START_STATES: AppState[] = [AppState.IDLE, AppState.MATCHED];

/**
 * The ONE state -> Application.status mapping.
 *  - in-run states        -> 'applying'
 *  - submitted / tracking -> 'submitted'
 *  - failed               -> 'failed'
 *  - needs_input          -> 'needs_input'
 *  - idle                 -> 'matched' (not started)
 *  - skipped              -> 'skipped'
 *  - unknown value        -> 'failed'
 */
export function mapStateToStatus(state: AppState | string): string {
  const s = state as AppState;
  switch (s) {
    case AppState.IDLE:
      return 'matched';
    case AppState.SUBMITTED:
    case AppState.TRACKING:
      return 'submitted';
    case AppState.FAILED:
      return 'failed';
    case AppState.NEEDS_INPUT:
      return 'needs_input';
    case AppState.SKIPPED:
      return 'skipped';
    case AppState.MATCHED:
    case AppState.RESUME_TAILORED:
    case AppState.ACCOUNT_CHECKED:
    case AppState.FORM_FILLING:
    case AppState.OTP_WAITING:
    case AppState.CAPTCHA_WAITING:
    case AppState.PAUSED_HITL:
      return 'applying';
    default: {
      // Exhaustiveness: adding an AppState without a case here is a compile error.
      const _exhaustive: never = s;
      void _exhaustive;
      // An unknown string is never silently treated as an in-flight run.
      return 'failed';
    }
  }
}

/**
 * Finite state machine for managing application lifecycle.
 * Each application instance gets its own state machine.
 */
export class ApplicationStateMachine {
  private readonly logger = new Logger('StateMachine');
  private currentState: AppState;
  private history: Array<{ from: AppState; to: AppState; action: string; timestamp: Date }> = [];

  /** Valid state transitions */
  static readonly TRANSITIONS: Transition[] = [
    // Happy path
    { from: AppState.IDLE, to: AppState.MATCHED, action: 'match_job' },
    { from: AppState.MATCHED, to: AppState.RESUME_TAILORED, action: 'tailor_resume' },
    { from: AppState.RESUME_TAILORED, to: AppState.ACCOUNT_CHECKED, action: 'check_account' },
    { from: AppState.ACCOUNT_CHECKED, to: AppState.FORM_FILLING, action: 'start_filling' },
    { from: AppState.FORM_FILLING, to: AppState.SUBMITTED, action: 'submit' },
    { from: AppState.SUBMITTED, to: AppState.TRACKING, action: 'start_tracking' },
    // OTP wait: reserved (no driver yet). Captcha/question/login moments never block a worker any more:
    // they park the run (`park`) with an Inbox item, and the user's answer starts a fresh run.
    { from: AppState.FORM_FILLING, to: AppState.OTP_WAITING, action: 'await_otp' },
    { from: AppState.OTP_WAITING, to: AppState.FORM_FILLING, action: 'otp_received' },
    // Multi-page forms (ReAct iterations)
    { from: AppState.FORM_FILLING, to: AppState.FORM_FILLING, action: 'continue_filling' },
    { from: AppState.FORM_FILLING, to: AppState.ACCOUNT_CHECKED, action: 'check_account' },
    { from: AppState.ACCOUNT_CHECKED, to: AppState.ACCOUNT_CHECKED, action: 'check_account' },
    // Park: the run ends and waits for the user
    ...PARKABLE.map((from) => ({ from, to: AppState.NEEDS_INPUT, action: 'park' })),
    // Left alone on purpose: the run found terms the user would not want accepted
    { from: AppState.FORM_FILLING, to: AppState.SKIPPED, action: 'skip' },
    // Fresh runs from failed/parked (`forNewRun` uses `restart`)
    { from: AppState.NEEDS_INPUT, to: AppState.IDLE, action: 'restart' },
    { from: AppState.FAILED, to: AppState.IDLE, action: 'restart' },
    { from: AppState.SKIPPED, to: AppState.IDLE, action: 'restart' },
    // Failure
    { from: AppState.IDLE, to: AppState.FAILED, action: 'fail' },
    { from: AppState.MATCHED, to: AppState.FAILED, action: 'fail' },
    { from: AppState.RESUME_TAILORED, to: AppState.FAILED, action: 'fail' },
    { from: AppState.ACCOUNT_CHECKED, to: AppState.FAILED, action: 'fail' },
    { from: AppState.FORM_FILLING, to: AppState.FAILED, action: 'fail' },
    { from: AppState.OTP_WAITING, to: AppState.FAILED, action: 'fail' },
    { from: AppState.CAPTCHA_WAITING, to: AppState.FAILED, action: 'fail' },
    { from: AppState.PAUSED_HITL, to: AppState.FAILED, action: 'fail' },
  ];

  constructor(initialState: AppState = AppState.IDLE) {
    this.currentState = initialState;
  }

  /**
   * Build a machine positioned to begin a fresh run from a persisted state string.
   * IDLE/MATCHED start as-is; FAILED/NEEDS_INPUT/SKIPPED use `restart`; anything else (a crashed
   * mid-run state, or a legacy/invalid value) is reset to IDLE.
   */
  /** Whether a persisted value is one of the known states (the single check used by every restore path). */
  static isValidState(value: unknown): value is AppState {
    return typeof value === 'string' && (Object.values(AppState) as string[]).includes(value);
  }

  static forNewRun(persisted: string | null | undefined): { machine: ApplicationStateMachine; normalizedFrom?: string } {
    const state = ApplicationStateMachine.isValidState(persisted) ? persisted : null;
    if (state && RUN_START_STATES.includes(state)) {
      return { machine: new ApplicationStateMachine(state) };
    }
    const machine = new ApplicationStateMachine(state ?? AppState.IDLE);
    if (state && machine.transition('restart')) {
      return { machine, normalizedFrom: state };
    }
    return { machine: new ApplicationStateMachine(AppState.IDLE), normalizedFrom: persisted ?? 'null' };
  }

  get state(): AppState {
    return this.currentState;
  }

  get transitionHistory() {
    return [...this.history];
  }

  /**
   * Attempt a state transition.
   * Returns true if successful, false if the transition is invalid.
   */
  transition(action: string): boolean {
    const validTransition = ApplicationStateMachine.TRANSITIONS.find(
      t => t.from === this.currentState && t.action === action,
    );

    if (!validTransition) {
      this.logger.warn(`Invalid transition: ${this.currentState} --[${action}]--> ???`);
      return false;
    }

    if (validTransition.guard && !validTransition.guard()) {
      this.logger.warn(`Guard blocked transition: ${this.currentState} --[${action}]--> ${validTransition.to}`);
      return false;
    }

    const from = this.currentState;
    this.currentState = validTransition.to;
    this.history.push({ from, to: validTransition.to, action, timestamp: new Date() });

    this.logger.debug(`${from} --[${action}]--> ${validTransition.to}`);
    return true;
  }

  /**
   * Get available actions from the current state.
   */
  availableActions(): string[] {
    return ApplicationStateMachine.TRANSITIONS
      .filter(t => t.from === this.currentState)
      .map(t => t.action);
  }

  /**
   * Check if the run has ended (terminal or parked).
   */
  isTerminal(): boolean {
    return [AppState.SUBMITTED, AppState.TRACKING, AppState.FAILED, AppState.NEEDS_INPUT].includes(this.currentState);
  }

  /**
   * Check if waiting for human input.
   */
  isWaitingForHuman(): boolean {
    return [
      AppState.OTP_WAITING,
      AppState.CAPTCHA_WAITING,
      AppState.PAUSED_HITL,
      AppState.NEEDS_INPUT,
    ].includes(this.currentState);
  }

  /**
   * Serialize state for database storage.
   */
  serialize(): { state: string; history: any[] } {
    return {
      state: this.currentState,
      history: this.history,
    };
  }

  /**
   * Restore from serialized state.
   */
  static deserialize(data: { state: string; history: any[] }): ApplicationStateMachine {
    let state = AppState.IDLE;
    if (ApplicationStateMachine.isValidState(data.state)) {
      state = data.state;
    } else {
      new Logger(ApplicationStateMachine.name).warn(`Unknown persisted state "${data.state}"; resetting to ${AppState.IDLE}`);
    }
    const sm = new ApplicationStateMachine(state);
    sm.history = data.history || [];
    return sm;
  }
}
