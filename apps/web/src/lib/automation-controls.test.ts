import { describe, expect, it } from 'vitest';
import type { AutomationLimits, AutopilotSettings } from './api';
import { gapRange, rangeError, toEasyApplyUpdate, toEasyApplyValues } from './automation-controls';

describe('Easy Apply settings', () => {
  it('shows minutes and saves seconds', () => {
    const v = toEasyApplyValues({ linkedinDailyCap: 10, linkedinMinGapSeconds: 240, linkedinOnlyMatching: true } as AutopilotSettings);
    expect(v).toEqual({ dailyCap: 10, gapMinutes: 4, onlyMatching: true });
    expect(toEasyApplyUpdate({ ...v, gapMinutes: 5 })).toEqual({ linkedinDailyCap: 10, linkedinMinGapSeconds: 300, linkedinOnlyMatching: true });
    expect(gapRange({ linkedinMinGapSeconds: { min: 120, max: 3600 } } as AutomationLimits)).toEqual({ min: 2, max: 60 });
  });
  it('explains what is wrong with a number', () => {
    const r = { min: 1, max: 1000 };
    expect(rangeError(10, r)).toBeUndefined();
    expect(rangeError(1001, r)).toBe('Enter 1 to 1000.');
    expect(rangeError(2.5, r)).toBe('Use a whole number.');
    expect(rangeError(NaN, r)).toBe('Enter a number.');
  });
});
