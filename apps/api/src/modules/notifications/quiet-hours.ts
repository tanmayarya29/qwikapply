/** Hour of day (0..23) in an IANA timezone; falls back to UTC on an invalid zone. */
export function localHour(now: Date, timezone: string): number {
  try {
    const h = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: timezone }).format(now);
    return parseInt(h, 10) % 24;
  } catch {
    return now.getUTCHours();
  }
}

/** [start, end) in local hours; supports overnight windows (e.g. 22 -> 7). Null/equal bounds = never quiet. */
export function isQuietHour(hour: number, start: number | null, end: number | null): boolean {
  if (start == null || end == null || start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}
