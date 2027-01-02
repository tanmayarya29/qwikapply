/**
 * What GitHub counted for the public repository, copied from its Traffic page (Insights > Traffic).
 * GitHub shows that page to the owner only and keeps 14 days, so these are fixed numbers with their dates.
 * To update: `gh api repos/tanmayarya29/qwikapply/traffic/clones` and the same with `views`.
 */
export const GITHUB_TRAFFIC = {
  from: '2026-12-24',
  to: '2027-01-01',
  clones: { total: 4428, unique: 645, perDay: [319, 625, 474, 521, 1096, 274, 301, 465, 353] },
  views: { total: 114, unique: 42, perDay: [1, 0, 8, 32, 26, 12, 15, 9, 11] },
};

const DAY = 86_400_000;

/** "24 December", or "24 Dec" when short. Dates are days on GitHub's calendar (UTC), so no time zone may move them. */
export const dayName = (date: string | number, month: 'long' | 'short' = 'long') =>
  new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month, timeZone: 'UTC' });

/** Each day with its count, oldest first. */
export const daysFrom = (from: string, perDay: number[]) =>
  perDay.map((count, i) => ({ day: dayName(Date.parse(from) + i * DAY, 'short'), count }));
