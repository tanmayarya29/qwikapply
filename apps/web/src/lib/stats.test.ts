import { describe, expect, it } from 'vitest';
import { bestBy, offerRate, share } from './stats';

describe('stats helpers', () => {
  it('offer rate is a dash until something was applied to', () => {
    expect(offerRate(0, 0)).toBe('—');
    expect(offerRate(2, 40)).toBe('5%');
  });
  it('best ignores tiny samples and breaks ties by volume', () => {
    expect(bestBy([{ applied: 1, rate: 1 }])).toBeNull();
    expect(bestBy([{ applied: 5, rate: 0.4 }, { applied: 9, rate: 0.4 }, { applied: 3, rate: 0.2 }])).toEqual({ applied: 9, rate: 0.4 });
  });
  it('share handles a zero base', () => {
    expect(share(1, 0)).toBeNull();
    expect(share(1, 4)).toBe(25);
  });
});
