import { describe, it, expect } from 'vitest';
import { AppState } from '../agents/core/state-machine';
import { isStaleApplying, selectStaleRuns, staleCutoff, staleRunWhere } from './stale-run';

const now = new Date('2026-01-01T12:00:00Z');
const budget = 30 * 60_000;
const ago = (ms: number) => new Date(now.getTime() - ms);
const OLD = ago(budget + 11 * 60_000);
const row = (over: any = {}) => ({ id: 'a', status: 'applying', updatedAt: OLD, submitAttemptedAt: null, ...over });

describe('stale-run sweeper selection', () => {
  it('builds the DB filter from budget + 10 minutes', () => {
    expect(staleRunWhere(now, budget)).toEqual({
      status: { in: ['applying', 'queued'] },
      updatedAt: { lt: staleCutoff(now, budget) },
    });
    expect(staleCutoff(now, budget).getTime()).toBe(now.getTime() - budget - 10 * 60_000);
  });

  it('fails an abandoned applying row as stale_run', () => {
    expect(selectStaleRuns([row()], {}, now, budget)).toEqual([
      { id: 'a', state: AppState.FAILED, outcome: { kind: 'failed', reason: 'stale_run' } },
    ]);
  });

  it('also handles queued rows whose job vanished', () => {
    expect(selectStaleRuns([row({ status: 'queued' })], { a: null }, now, budget)).toHaveLength(1);
  });

  it('parks a row with a recorded submit attempt as needs_input/submit_unconfirmed', () => {
    const [a] = selectStaleRuns([row({ submitAttemptedAt: ago(60_000) })], {}, now, budget);
    expect(a.state).toBe(AppState.NEEDS_INPUT);
    expect(a.outcome).toEqual({ kind: 'needs_input', reason: 'submit_unconfirmed' });
  });

  it.each(['active', 'waiting', 'delayed', 'prioritized', 'waiting-children'])('skips rows with a %s job', (s) => {
    expect(selectStaleRuns([row()], { a: s }, now, budget)).toEqual([]);
  });

  it.each(['failed', 'completed'])('does not treat a retained %s job as live', (s) => {
    expect(selectStaleRuns([row()], { a: s }, now, budget)).toHaveLength(1);
  });

  it('skips fresh rows, within-grace rows and non-run statuses', () => {
    const rows = [
      row({ id: 'fresh', updatedAt: ago(1000) }),
      row({ id: 'grace', updatedAt: ago(budget + 5 * 60_000) }),
      row({ id: 'done', status: 'submitted' }),
      row({ id: 'failed', status: 'failed' }),
    ];
    expect(selectStaleRuns(rows, {}, now, budget)).toEqual([]);
  });

  it('isStaleApplying only flags applying rows older than the run budget', () => {
    expect(isStaleApplying({ status: 'applying', updatedAt: ago(budget + 1) }, now, budget)).toBe(true);
    expect(isStaleApplying({ status: 'applying', updatedAt: ago(budget - 1) }, now, budget)).toBe(false);
    expect(isStaleApplying({ status: 'queued', updatedAt: ago(budget * 2) }, now, budget)).toBe(false);
  });
});
