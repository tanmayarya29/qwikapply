import { describe, it, expect } from 'vitest';
import { MAX_AUTO_RETRIES, isRetryable, retryCandidateWhere, shouldIncrementRetry } from './retry-policy';

const now = new Date('2026-01-01T12:00:00Z');
const past = new Date('2026-01-01T11:00:00Z');
const future = new Date('2026-01-01T13:00:00Z');

describe('retry cron selection', () => {
  it('builds the DB filter: failed, under the cap, nextRetryAt null or due', () => {
    expect(retryCandidateWhere(now)).toMatchObject({
      status: 'failed',
      archivedAt: null,
      retryCount: { lt: MAX_AUTO_RETRIES },
      submitAttemptedAt: null,
      job: { isActive: true },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    });
    expect(retryCandidateWhere(now).NOT.length).toBeGreaterThanOrEqual(4);
  });

  it.each([
    [{ status: 'failed', retryCount: 0, nextRetryAt: null }, true],
    [{ status: 'failed', retryCount: 2, nextRetryAt: past }, true],
    [{ status: 'failed', retryCount: 2, nextRetryAt: now }, true],
    [{ status: 'failed', retryCount: 3, nextRetryAt: null }, false],
    [{ status: 'failed', retryCount: 0, nextRetryAt: future }, false],
    [{ status: 'failed', retryCount: 0, nextRetryAt: null, submitAttemptedAt: past }, false],
    [{ status: 'failed', retryCount: 0, nextRetryAt: null, submitAttemptedAt: null }, true],
    [{ status: 'needs_input', retryCount: 0, nextRetryAt: null }, false],
    [{ status: 'submitted', retryCount: 0, nextRetryAt: null }, false],
    [{ status: 'queued', retryCount: 0, nextRetryAt: null }, false],
  ])('isRetryable(%o) = %s', (app, expected) => {
    expect(isRetryable(app, now)).toBe(expected);
  });
});

describe('retry increment rule', () => {
  it('does not consume a retry for rate_limited failures', () => {
    expect(shouldIncrementRetry('rate_limited')).toBe(false);
  });
  it.each(['site_error_page', 'stale_run', 'timeout', null, undefined, ''])('consumes a retry for %j', (e) => {
    expect(shouldIncrementRetry(e as any)).toBe(true);
  });
});

describe('rate-limited rows are re-run by the retry cron (finding 1)', () => {
  it('a failed/rate_limited row whose nextRetryAt is due is retryable and does not consume a retry', () => {
    const row = { status: 'failed', retryCount: 3 - 1, nextRetryAt: past, lastError: 'rate_limited' };
    expect(isRetryable(row, now)).toBe(true);
    expect(shouldIncrementRetry(row.lastError)).toBe(false);
  });
  it('a not-yet-due rate_limited row waits for nextRetryAt', () => {
    expect(isRetryable({ status: 'failed', retryCount: 0, nextRetryAt: future }, now)).toBe(false);
  });
  it('a rate_limited row with submitAttemptedAt set is never retried', () => {
    expect(isRetryable({ status: 'failed', retryCount: 0, nextRetryAt: past, submitAttemptedAt: past }, now)).toBe(false);
  });
});
