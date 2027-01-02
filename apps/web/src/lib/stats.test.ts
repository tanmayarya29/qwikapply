import { describe, expect, it } from 'vitest';
import { bestBy, share } from './stats';

describe('stats helpers', () => {
  const row = (applied: number, responses: number) => ({ applied, responses, rate: responses / applied });
  it('best ignores tiny samples and rows nobody replied to, and breaks ties by volume', () => {
    expect(bestBy([row(1, 1), row(90, 0)])).toBeNull();
    expect(bestBy([row(20, 8), row(40, 16), row(50, 2)])).toEqual(row(40, 16));
  });
  it('share handles a zero base', () => {
    expect(share(1, 0)).toBeNull();
    expect(share(1, 4)).toBe(25);
  });
});
