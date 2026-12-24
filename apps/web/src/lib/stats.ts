/** Offers as a share of applications sent; a dash until something has been sent. */
export function offerRate(offers: number | undefined, applied: number | undefined): string {
  if (!applied || offers == null) return '—';
  return `${Math.min(100, Math.round((offers / applied) * 100))}%`;
}

export const MIN_FOR_BEST = 3;

/** The row with the highest reply rate, ignoring ones with too few applications to mean anything. */
export function bestBy<T extends { applied: number; rate: number }>(rows: T[]): T | null {
  const ok = rows.filter((r) => r.applied >= MIN_FOR_BEST);
  if (!ok.length) return null;
  return ok.reduce((b, r) => (r.rate > b.rate || (r.rate === b.rate && r.applied > b.applied) ? r : b));
}

/** Share of `of` as a whole percent; null when there is nothing to divide by. */
export function share(n: number, of: number): number | null {
  return of > 0 ? Math.round((n / of) * 100) : null;
}
