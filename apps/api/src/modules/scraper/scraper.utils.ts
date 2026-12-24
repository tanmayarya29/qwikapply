/**
 * Parses relative "posted" strings such as "3 days ago" / "2 weeks ago".
 * Never throws: anything unparseable (or "Recently") returns `now`.
 */
export function parsePostedAt(raw: string | undefined | null, now: Date = new Date()): Date {
  const date = new Date(now);
  if (!raw) return date;
  const m = raw.trim().match(/^(\d+)\s*\+?\s*(minute|hour|day|week|month)s?\b/i);
  if (!m) return date;

  const amount = parseInt(m[1], 10);
  if (!Number.isFinite(amount)) return date;
  switch (m[2].toLowerCase()) {
    case 'minute':
      date.setMinutes(date.getMinutes() - amount);
      break;
    case 'hour':
      date.setHours(date.getHours() - amount);
      break;
    case 'day':
      date.setDate(date.getDate() - amount);
      break;
    case 'week':
      date.setDate(date.getDate() - amount * 7);
      break;
    case 'month':
      date.setMonth(date.getMonth() - amount);
      break;
  }
  return date;
}
