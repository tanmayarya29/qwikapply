import { describe, it, expect } from 'vitest';
import { formatPay, payPeriod } from './pay-range';

describe('formatPay', () => {
  it.each([
    [[{ min: 45.5, max: 60, currency: 'USD', period: 'hour' as const }], 'USD 45.5 to 60 an hour'],
    [[{ min: 5000, max: 5000, currency: 'SGD', period: 'month' as const }], 'SGD 5,000 a month'],
    [[{ min: 90000, max: null, currency: 'EUR' }], 'EUR from 90,000'],
    [[{ min: 0, max: 90000, currency: 'EUR' }], 'EUR up to 90,000'],
    [[{ min: 1, max: 2, currency: 'USD' }, { min: 1, max: 2, currency: 'USD' }], 'USD 1 to 2'],
    [
      [{ min: 100, max: 200, currency: 'USD' }, { min: 90, max: 150, currency: 'CAD' }],
      'USD 100 to 200; CAD 90 to 150 (varies by location or level)',
    ],
  ])('%j', (ranges, text) => expect(formatPay(ranges)).toBe(text));

  it('says nothing when the board gives no usable amount', () => {
    expect(formatPay([])).toBeUndefined();
    expect(formatPay([{ min: 0, max: 0, currency: 'USD' }, { min: 5, max: 9 }, { min: 9, max: 5, currency: 'USD' }])).toBeUndefined();
  });
});

describe('payPeriod', () => {
  it('reads Ashby and Lever wording and leaves the rest unknown', () => {
    expect(['1 YEAR', 'per-hour-wage', '2 WEEK', 'one-time', null].map(payPeriod)).toEqual(['year', 'hour', undefined, undefined, undefined]);
  });
});
