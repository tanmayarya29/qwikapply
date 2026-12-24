import { describe, it, expect } from 'vitest';
import { AppState } from '../agents/core/state-machine';
import {
  RunAbort,
  SUBMIT_REJECTED,
  SUBMIT_UNCONFIRMED,
  buildTerminalUpdate,
  finalizeOutcome,
  needsInputOutcomeForWaitState,
  outcomeToState,
  shortReason,
  terminalWriteWhere,
} from './run-outcome';

const now = new Date('2026-01-01T00:00:00Z');

describe('run outcomes', () => {
  it('submitted: status submitted, appliedAt = now, no error', () => {
    expect(buildTerminalUpdate({ kind: 'submitted' }, AppState.SUBMITTED, now)).toEqual({
      stateMachineState: 'submitted',
      status: 'submitted',
      appliedAt: now,
      lastError: null,
      nextRetryAt: null,
    });
  });

  it('failed: status failed with lastError, optional nextRetryAt, no appliedAt', () => {
    const next = new Date('2026-01-01T01:00:00Z');
    const u = buildTerminalUpdate({ kind: 'failed', reason: 'rate_limited', nextRetryAt: next }, AppState.FAILED, now);
    expect(u).toEqual({
      stateMachineState: 'failed',
      status: 'failed',
      lastError: 'rate_limited',
      nextRetryAt: next,
    });
    expect('appliedAt' in u).toBe(false);
  });

  it.each(['captcha', 'login_required', 'question_unanswered', 'max_iterations', 'no_progress', 'timeout'])(
    'needs_input (%s): status needs_input with the reason as lastError',
    (reason) => {
      const u = buildTerminalUpdate({ kind: 'needs_input', reason }, AppState.NEEDS_INPUT, now);
      expect(u.status).toBe('needs_input');
      expect(u.stateMachineState).toBe('needs_input');
      expect(u.lastError).toBe(reason);
      expect(u.nextRetryAt).toBeNull();
    },
  );

  it('never yields status applying for any outcome', () => {
    const outcomes = [
      { kind: 'submitted' as const },
      { kind: 'failed' as const, reason: 'x' },
      { kind: 'needs_input' as const, reason: 'y' },
    ];
    for (const o of outcomes) {
      expect(buildTerminalUpdate(o, outcomeToState(o), now).status).not.toBe('applying');
    }
  });

  it('shortReason collapses whitespace and truncates', () => {
    expect(shortReason(new Error('a\n  b'))).toBe('a b');
    expect(shortReason('x'.repeat(500)).length).toBe(200);
    expect(shortReason(undefined)).toBe('unknown');
  });

  it('RunAbort carries its outcome', () => {
    const e = new RunAbort({ kind: 'needs_input', reason: 'timeout' });
    expect(e.outcome).toEqual({ kind: 'needs_input', reason: 'timeout' });
    expect(e).toBeInstanceOf(Error);
  });
});

describe('submit rejected (submitNotSent)', () => {
  const rejected = { kind: 'needs_input' as const, reason: 'submit_rejected', submitNotSent: true };

  it('survives finalizeOutcome even though a submit click was recorded (it is not converted to submit_unconfirmed)', () => {
    expect(finalizeOutcome(rejected, true)).toBe(rejected);
    // ...whereas an ordinary park after a recorded click still becomes submit_unconfirmed
    expect(finalizeOutcome({ kind: 'needs_input', reason: 'timeout' }, true)).toEqual({ kind: 'needs_input', reason: SUBMIT_UNCONFIRMED });
  });

  it('clears submitAttemptedAt in the SAME terminal write that parks the run', () => {
    expect(buildTerminalUpdate(rejected, AppState.NEEDS_INPUT, now)).toEqual({
      stateMachineState: 'needs_input',
      status: 'needs_input',
      lastError: 'submit_rejected',
      nextRetryAt: null,
      submitAttemptedAt: null,
    });
  });

  it('other outcomes never touch submitAttemptedAt', () => {
    for (const o of [{ kind: 'submitted' as const }, { kind: 'failed' as const, reason: 'x' }, { kind: 'needs_input' as const, reason: 'y' }]) {
      expect('submitAttemptedAt' in buildTerminalUpdate(o, outcomeToState(o), now)).toBe(false);
    }
  });
});

describe('submit-unconfirmed handling', () => {
  it('turns any non-submitted outcome into needs_input/submit_unconfirmed once a submit was attempted', () => {
    for (const o of [
      { kind: 'failed' as const, reason: 'x' },
      { kind: 'needs_input' as const, reason: 'timeout' },
    ]) {
      expect(finalizeOutcome(o, true)).toEqual({ kind: 'needs_input', reason: SUBMIT_UNCONFIRMED });
    }
    const u = buildTerminalUpdate(finalizeOutcome({ kind: 'failed', reason: 'x' }, true), AppState.NEEDS_INPUT, now);
    expect(u.status).toBe('needs_input');
    expect(u.lastError).toBe('submit_unconfirmed');
  });

  it('leaves outcomes alone when no submit was attempted, and never touches submitted', () => {
    const f = { kind: 'failed' as const, reason: 'x' };
    expect(finalizeOutcome(f, false)).toBe(f);
    const s = { kind: 'submitted' as const };
    expect(finalizeOutcome(s, true)).toBe(s);
  });

  it('maps wait states to a needs_input outcome and other states to null', () => {
    expect(needsInputOutcomeForWaitState(AppState.CAPTCHA_WAITING)).toEqual({ kind: 'needs_input', reason: 'captcha' });
    expect(needsInputOutcomeForWaitState(AppState.OTP_WAITING)).toEqual({ kind: 'needs_input', reason: 'otp' });
    expect(needsInputOutcomeForWaitState(AppState.PAUSED_HITL)).toMatchObject({ kind: 'needs_input' });
    expect(needsInputOutcomeForWaitState(AppState.FORM_FILLING)).toBeNull();
  });

  it('only failed/needs_input writes are guarded against downgrading a submitted row', () => {
    expect(terminalWriteWhere('a', { kind: 'submitted' })).toEqual({ id: 'a' });
    for (const o of [
      { kind: 'failed' as const, reason: 'x' },
      { kind: 'needs_input' as const, reason: 'y' },
    ]) {
      const w: any = terminalWriteWhere('a', o);
      expect(w.status.notIn).toContain('submitted');
    }
  });
});

describe('submit_rejected keeps the double-submit marker', () => {
  it('finalizeOutcome keeps submit_rejected as-is when the marker is set (not converted)', () => {
    const o = { kind: 'needs_input' as const, reason: SUBMIT_REJECTED, inboxCreated: true };
    expect(finalizeOutcome(o, true)).toBe(o);
  });
  it('buildTerminalUpdate for submit_rejected does NOT clear submitAttemptedAt', () => {
    const u = buildTerminalUpdate({ kind: 'needs_input', reason: SUBMIT_REJECTED }, AppState.NEEDS_INPUT, now);
    expect('submitAttemptedAt' in u).toBe(false);
    expect(u).toMatchObject({ status: 'needs_input', lastError: 'submit_rejected' });
  });
  it('only submitNotSent (a captcha-blocked click) clears the marker', () => {
    const u = buildTerminalUpdate({ kind: 'needs_input', reason: 'captcha', submitNotSent: true }, AppState.NEEDS_INPUT, now);
    expect(u).toMatchObject({ submitAttemptedAt: null });
  });
});

describe('finalizeOutcome keeps an existing submit_unconfirmed park', () => {
  it('does not drop inboxCreated (avoids a duplicate Inbox item)', async () => {
    const { finalizeOutcome } = await import('./run-outcome');
    const o: any = { kind: 'needs_input', reason: 'submit_unconfirmed', inboxCreated: true };
    expect(finalizeOutcome(o, true)).toBe(o);
  });
});
