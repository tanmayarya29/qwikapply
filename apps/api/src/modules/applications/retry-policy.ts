import { AppStatus } from './statuses';

/** Auto-retry limits for failed applications (driven by Application.retryCount / nextRetryAt). */
export const MAX_AUTO_RETRIES = 3;

/** Errors that represent a permanently closed/removed posting and must never be auto-retried. */
const TERMINAL_RETRY_ERRORS = ['closed', '404', 'expired', 'removed', 'not_found', 'no longer'];

/** Prisma `where` for the retry cron: active non-archived failed apps, under the retry cap, and due. */
export function retryCandidateWhere(now: Date = new Date()) {
  return {
    status: AppStatus.FAILED,
    archivedAt: null,
    retryCount: { lt: MAX_AUTO_RETRIES },
    // A recorded-but-unconfirmed submit click must never be auto-retried (could double-submit).
    submitAttemptedAt: null,
    job: { isActive: true },
    NOT: TERMINAL_RETRY_ERRORS.map((term) => ({ lastError: { contains: term, mode: 'insensitive' as const } })),
    OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
  };
}

/** Pure predicate equivalent of `retryCandidateWhere`, used as a defensive post-filter and in tests. */
export function isRetryable(
  app: { status: string; retryCount: number; nextRetryAt: Date | null; submitAttemptedAt?: Date | null },
  now: Date = new Date(),
): boolean {
  return (
    app.status === AppStatus.FAILED &&
    !app.submitAttemptedAt &&
    app.retryCount < MAX_AUTO_RETRIES &&
    (app.nextRetryAt === null || app.nextRetryAt.getTime() <= now.getTime())
  );
}

/** A rate-limited failure is not the run's fault, so the retry cron must not consume a retry for it. */
export function shouldIncrementRetry(lastError: string | null | undefined): boolean {
  return lastError !== 'rate_limited';
}
