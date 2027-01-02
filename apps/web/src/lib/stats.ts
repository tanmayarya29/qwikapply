export const MIN_FOR_BEST = 20;

/** The row with the highest reply rate, ignoring ones without a reply or with too few applications to mean anything. */
export function bestBy<T extends { applied: number; responses: number; rate: number }>(rows: T[]): T | null {
  const ok = rows.filter((r) => r.applied >= MIN_FOR_BEST && r.responses > 0);
  if (!ok.length) return null;
  return ok.reduce((b, r) => (r.rate > b.rate || (r.rate === b.rate && r.applied > b.applied) ? r : b));
}

/** Share of `of` as a whole percent; null when there is nothing to divide by. */
export function share(n: number, of: number): number | null {
  return of > 0 ? Math.round((n / of) * 100) : null;
}
