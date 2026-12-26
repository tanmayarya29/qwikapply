import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState, ApplicationStateMachine, mapStateToStatus } from './state-machine';

const T = ApplicationStateMachine.TRANSITIONS;

describe('ApplicationStateMachine transitions', () => {
  it.each(T.map((t) => [t.from, t.action, t.to] as const))(
    '%s --[%s]--> %s is valid',
    (from, action, to) => {
      const sm = new ApplicationStateMachine(from);
      expect(sm.transition(action)).toBe(true);
      expect(sm.state).toBe(to);
    },
  );

  it('rejects every (state, action) pair that is not in the table, leaving state unchanged', () => {
    const actions = [...new Set(T.map((t) => t.action))];
    for (const from of Object.values(AppState)) {
      for (const action of actions) {
        const valid = T.some((t) => t.from === from && t.action === action);
        if (valid) continue;
        const sm = new ApplicationStateMachine(from);
        expect(sm.transition(action), `${from} --[${action}]`).toBe(false);
        expect(sm.state).toBe(from);
      }
    }
  });

  it('rejects unknown actions', () => {
    const sm = new ApplicationStateMachine(AppState.IDLE);
    expect(sm.transition('does_not_exist')).toBe(false);
  });

  it('walks the full happy path from IDLE to TRACKING', () => {
    const sm = new ApplicationStateMachine(AppState.IDLE);
    for (const a of ['match_job', 'tailor_resume', 'check_account', 'start_filling', 'submit', 'start_tracking']) {
      expect(sm.transition(a), a).toBe(true);
    }
    expect(sm.state).toBe(AppState.TRACKING);
  });

  it('can start from MATCHED (skip match_job) and reach FORM_FILLING', () => {
    const sm = new ApplicationStateMachine(AppState.MATCHED);
    expect(sm.transition('match_job')).toBe(false);
    for (const a of ['tailor_resume', 'check_account', 'start_filling']) {
      expect(sm.transition(a), a).toBe(true);
    }
    expect(sm.state).toBe(AppState.FORM_FILLING);
  });

  it('records history', () => {
    const sm = new ApplicationStateMachine(AppState.IDLE);
    sm.transition('match_job');
    expect(sm.transitionHistory).toHaveLength(1);
    expect(sm.transitionHistory[0]).toMatchObject({ from: AppState.IDLE, to: AppState.MATCHED, action: 'match_job' });
  });
});

describe('park / restart', () => {
  it.each([AppState.FORM_FILLING, AppState.CAPTCHA_WAITING, AppState.OTP_WAITING, AppState.PAUSED_HITL])(
    'parks from %s into NEEDS_INPUT',
    (from) => {
      const sm = new ApplicationStateMachine(from);
      expect(sm.transition('park')).toBe(true);
      expect(sm.state).toBe(AppState.NEEDS_INPUT);
      expect(sm.isTerminal()).toBe(true);
      expect(sm.isWaitingForHuman()).toBe(true);
    },
  );

  it.each([AppState.IDLE, AppState.MATCHED, AppState.RESUME_TAILORED, AppState.ACCOUNT_CHECKED, AppState.SUBMITTED, AppState.FAILED])(
    'cannot park from %s',
    (from) => {
      expect(new ApplicationStateMachine(from).transition('park')).toBe(false);
    },
  );

  it('has no `resume` edge (forNewRun uses `restart`)', () => {
    expect(T.some((t) => t.action === 'resume')).toBe(false);
    const sm = new ApplicationStateMachine(AppState.NEEDS_INPUT);
    expect(sm.transition('resume')).toBe(false);
    expect(sm.transition('restart')).toBe(true);
    expect(sm.transition('match_job')).toBe(true);
  });

  it.each([AppState.FAILED, AppState.NEEDS_INPUT])('restart goes %s -> IDLE', (from) => {
    const sm = new ApplicationStateMachine(from);
    expect(sm.transition('restart')).toBe(true);
    expect(sm.state).toBe(AppState.IDLE);
  });

  it('restart is not allowed from SUBMITTED', () => {
    expect(new ApplicationStateMachine(AppState.SUBMITTED).transition('restart')).toBe(false);
  });

  it('no blocking in-run human waits remain (captcha / question / login park instead)', () => {
    for (const action of ['await_captcha', 'captcha_solved', 'need_human', 'human_responded']) {
      expect(T.some((t) => t.action === action), action).toBe(false);
    }
    const sm = new ApplicationStateMachine(AppState.FORM_FILLING);
    expect(sm.transition('await_captcha')).toBe(false);
    expect(sm.transition('need_human')).toBe(false);
    expect(sm.transition('park')).toBe(true);
    expect(sm.state).toBe(AppState.NEEDS_INPUT);
  });

  it('the reserved OTP wait still resolves back to FORM_FILLING', () => {
    const otp = new ApplicationStateMachine(AppState.FORM_FILLING);
    expect(otp.transition('await_otp')).toBe(true);
    expect(otp.transition('otp_received')).toBe(true);
    expect(otp.state).toBe(AppState.FORM_FILLING);
  });
});

describe('forNewRun normalization', () => {
  it('keeps IDLE and MATCHED as-is', () => {
    expect(ApplicationStateMachine.forNewRun('idle').machine.state).toBe(AppState.IDLE);
    expect(ApplicationStateMachine.forNewRun('matched').machine.state).toBe(AppState.MATCHED);
    expect(ApplicationStateMachine.forNewRun('matched').normalizedFrom).toBeUndefined();
  });

  it.each(['failed', 'needs_input', 'skipped'])('applies restart from %s', (state) => {
    const { machine, normalizedFrom } = ApplicationStateMachine.forNewRun(state);
    expect(machine.state).toBe(AppState.IDLE);
    expect(normalizedFrom).toBe(state);
  });

  it.each(['form_filling', 'tailored', 'garbage', '', null, undefined])('resets stale/invalid state %s to IDLE', (state) => {
    expect(ApplicationStateMachine.forNewRun(state as any).machine.state).toBe(AppState.IDLE);
  });

  it('a normalized machine can walk the start path', () => {
    for (const persisted of ['idle', 'matched', 'failed', 'needs_input', 'tailored']) {
      const sm = ApplicationStateMachine.forNewRun(persisted).machine;
      if (sm.state === AppState.IDLE) expect(sm.transition('match_job')).toBe(true);
      for (const a of ['tailor_resume', 'check_account', 'start_filling']) {
        expect(sm.transition(a), `${persisted}: ${a}`).toBe(true);
      }
    }
  });
});

describe('mapStateToStatus', () => {
  const expected: Record<AppState, string> = {
    [AppState.IDLE]: 'matched',
    [AppState.MATCHED]: 'applying',
    [AppState.RESUME_TAILORED]: 'applying',
    [AppState.ACCOUNT_CHECKED]: 'applying',
    [AppState.FORM_FILLING]: 'applying',
    [AppState.OTP_WAITING]: 'applying',
    [AppState.CAPTCHA_WAITING]: 'applying',
    [AppState.PAUSED_HITL]: 'applying',
    [AppState.SUBMITTED]: 'submitted',
    [AppState.TRACKING]: 'submitted',
    [AppState.FAILED]: 'failed',
    [AppState.NEEDS_INPUT]: 'needs_input',
    [AppState.SKIPPED]: 'skipped',
  };

  it('covers every state', () => {
    expect(Object.keys(expected).sort()).toEqual(Object.values(AppState).sort());
  });

  it.each(Object.entries(expected))('%s -> %s', (state, status) => {
    expect(mapStateToStatus(state as AppState)).toBe(status);
  });
});

describe('mapStateToStatus unknown input', () => {
  it.each(['bogus', '', 'tailored', 'APPLYING'])('maps unknown %j to failed, never applying', (v) => {
    expect(mapStateToStatus(v)).toBe('failed');
  });
});

describe('orchestrator reachability', () => {
  const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
  const orchestrator = read('../../automation/orchestrator.service.ts');
  const machine = read('./state-machine.ts');

  const callActions = (src: string) =>
    [...src.matchAll(/\b(?:step|transition)\(\s*["']([a-z_]+)["']\s*\)/g)].map((m) => m[1]);

  // Outcome actions are chosen by applyOutcomeToMachine's ternary rather than a literal step() call.
  const applyOutcomeBody = orchestrator.slice(orchestrator.indexOf('private applyOutcomeToMachine'));
  const outcomeActions = ['submit', 'park', 'skip', 'fail'].filter((a) => applyOutcomeBody.includes(`"${a}"`));

  const used = new Set<string>([
    ...callActions(orchestrator),
    ...callActions(machine), // forNewRun -> restart
    ...outcomeActions,
  ]);

  it('finds the orchestrator step() actions (sanity check on the scan)', () => {
    expect(used.has('start_filling')).toBe(true);
    expect(used.has('restart')).toBe(true);
    expect(outcomeActions.sort()).toEqual(['fail', 'park', 'skip', 'submit']);
  });

  it('SUBMITTED is reachable from IDLE using only actions the orchestrator uses', () => {
    const seen = new Set<AppState>([AppState.IDLE]);
    const queue = [AppState.IDLE];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const t of T) {
        if (t.from === cur && used.has(t.action) && !seen.has(t.to)) {
          seen.add(t.to);
          queue.push(t.to);
        }
      }
    }
    expect(seen.has(AppState.SUBMITTED)).toBe(true);
  });

  // Edges kept for states that have no runtime driver yet (OTP handling, post-submit tracking,
  // per-page loop marker). Keep this list EXACT: wiring one up, or adding a new dead edge, fails.
  const RESERVED_UNUSED = ['await_otp', 'continue_filling', 'otp_received', 'start_tracking'];

  it('every action in the transition table is used (or explicitly reserved)', () => {
    const unused = [...new Set(T.map((t) => t.action))].filter((a) => !used.has(a)).sort();
    expect(unused).toEqual(RESERVED_UNUSED);
  });
});

describe('ApplicationStateMachine.deserialize', () => {
  it('falls back to idle for an unknown state and still accepts transitions', () => {
    const sm = ApplicationStateMachine.deserialize({ state: 'tailored', history: [] });
    expect(sm.state).toBe(AppState.IDLE);
    expect(sm.availableActions().length).toBeGreaterThan(0);
    expect(sm.transition('match_job')).toBe(true);
  });

  it('keeps a known state and its history', () => {
    const sm = ApplicationStateMachine.deserialize({ state: AppState.FORM_FILLING, history: [{ x: 1 }] });
    expect(sm.state).toBe(AppState.FORM_FILLING);
    expect(sm.transitionHistory).toHaveLength(1);
  });
});

describe('ApplicationStateMachine.isValidState / deserialize edge cases', () => {
  it('rejects non-strings and unknown values', () => {
    for (const v of [null, undefined, 42, {}, '', 'tailored']) expect(ApplicationStateMachine.isValidState(v)).toBe(false);
    expect(ApplicationStateMachine.isValidState(AppState.MATCHED)).toBe(true);
  });

  it('keeps history when an unknown state falls back to idle', () => {
    const history = [{ from: AppState.IDLE, to: AppState.MATCHED, event: 'match_job', at: 1 }];
    const sm = ApplicationStateMachine.deserialize({ state: null as any, history });
    expect(sm.state).toBe(AppState.IDLE);
    expect(sm.serialize().history).toEqual(history);
  });
});
