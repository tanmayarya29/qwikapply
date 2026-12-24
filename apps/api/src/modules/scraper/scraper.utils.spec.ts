import { describe, it, expect } from 'vitest';
import { parsePostedAt } from './scraper.utils';

const now = new Date('2026-03-15T12:00:00Z');

describe('parsePostedAt', () => {
  it.each([undefined, null, '', 'Recently', 'Just now', 'garbage', '5', 'days ago'])('returns now for %s without throwing', (raw) => {
    expect(parsePostedAt(raw as any, now).getTime()).toBe(now.getTime());
  });

  it('parses relative units', () => {
    expect(parsePostedAt('30 minutes ago', now).getTime()).toBe(now.getTime() - 30 * 60_000);
    expect(parsePostedAt('2 hours ago', now).getTime()).toBe(now.getTime() - 2 * 3_600_000);
    expect(parsePostedAt('3 days ago', now).getUTCDate()).toBe(12);
    expect(parsePostedAt('1 week ago', now).getUTCDate()).toBe(8);
    expect(parsePostedAt('1 month ago', now).getUTCMonth()).toBe(1);
  });
});
