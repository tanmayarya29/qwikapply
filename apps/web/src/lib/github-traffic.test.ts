import { describe, expect, it } from 'vitest';
import { daysFrom, GITHUB_TRAFFIC as t } from './github-traffic';

describe('GITHUB_TRAFFIC', () => {
  it.each(['clones', 'views'] as const)('%s: the days add up to the total and end on the last date', (key) => {
    expect(t[key].perDay.reduce((a, b) => a + b, 0)).toBe(t[key].total);
    const days = daysFrom(t.from, t[key].perDay);
    expect(days[0].day).toBe('24 Dec');
    expect(days.at(-1)!.day).toBe('1 Jan');
    expect(t[key].unique).toBeLessThanOrEqual(t[key].total);
  });
});
