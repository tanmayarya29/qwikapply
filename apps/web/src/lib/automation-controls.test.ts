import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS, PRESETS, clampToLimits, hoursToMinutes, mapServerErrors, matchPreset, minutesToHours, minutesToSeconds,
  resolveLimits, riskWarnings, secondsToMinutes, toUpdate, toValues, validate,
} from './automation-controls';
import type { AutopilotSettings } from './api';

const balanced = PRESETS[1].values;
const settings = (extra: Record<string, unknown> = {}) => ({ id: 'x', dailyCap: 5, ...extra }) as unknown as AutopilotSettings;

describe('unit conversions', () => {
  it('hours <-> minutes', () => {
    expect(hoursToMinutes(1.5)).toBe(90);
    expect(minutesToHours(120)).toBe(2);
  });
  it('minutes <-> seconds', () => {
    expect(minutesToSeconds(4)).toBe(240);
    expect(secondsToMinutes(150)).toBe(2.5);
  });
});

describe('presets', () => {
  it('balanced equals the defaults when nothing is stored yet', () => {
    expect(toValues(settings())).toEqual(balanced);
    expect(matchPreset(toValues(settings()))).toBe('balanced');
  });
  it('matches each preset and reports custom otherwise', () => {
    for (const p of PRESETS) expect(matchPreset(p.values)).toBe(p.id);
    expect(matchPreset({ ...balanced, scanMaxPerDay: 4 })).toBe('custom');
  });
  it('presets are valid for the default limits', () => {
    for (const p of PRESETS) expect(validate(p.values, DEFAULT_LIMITS)).toEqual({});
  });
  it('searches per scan are 3, 5 and 10 for gentle, balanced and fast', () => {
    expect(PRESETS.map((p) => p.values.scanSearches)).toEqual([3, 5, 10]);
  });
  it('clamps searches per scan to the limit', () => {
    const l = resolveLimits({ limits: { scanSearches: { min: 1, max: 4 } } });
    expect(clampToLimits(PRESETS[2].values, l).scanSearches).toBe(4);
  });
  it('clamps into lower ceilings', () => {
    const l = resolveLimits({ limits: { serverParallel: { min: 1, max: 2 }, extensionTabs: { min: 1, max: 1 }, scanParallel: { min: 1, max: 2 } } });
    const c = clampToLimits(PRESETS[2].values, l);
    expect(c.serverParallel).toBe(2);
    expect(c.extensionTabs).toBe(1);
    expect(c.scanParallel).toBe(2);
  });
});

describe('limits', () => {
  it('falls back to the default ranges', () => {
    expect(resolveLimits(undefined)).toEqual(DEFAULT_LIMITS);
  });
  it('uses admin ceilings from the API', () => {
    const l = resolveLimits({ limits: { linkedinDailyCap: { min: 0, max: 100 }, serverParallel: { min: 1, max: 10 } } });
    expect(l.linkedinDailyCap.max).toBe(100);
    expect(validate({ ...balanced, linkedinDailyCap: 80, serverParallel: 9 }, l)).toEqual({});
    expect(validate({ ...balanced, linkedinDailyCap: 80 }, DEFAULT_LIMITS).linkedinDailyCap).toBeTruthy();
  });
  it('flags out-of-range, fractional and half-hour violations', () => {
    const e = validate({ ...balanced, scanMaxPerDay: 9, scanGapHours: 1.25, linkedinGapMinutes: 1, serverParallel: 2.5 }, DEFAULT_LIMITS);
    expect(Object.keys(e).sort()).toEqual(['linkedinGapMinutes', 'scanGapHours', 'scanMaxPerDay', 'serverParallel']);
    expect(validate({ ...balanced, scanMaxPages: NaN }, DEFAULT_LIMITS).scanMaxPages).toBe('Enter a number.');
  });
});

describe('scanParallel', () => {
  it('presets use 1, 3 and 5 tabs and map to and from the API', () => {
    expect(PRESETS.map((p) => p.values.scanParallel)).toEqual([1, 3, 5]);
    expect(toUpdate({ ...balanced, scanParallel: 4 }).scanParallel).toBe(4);
    expect(toValues({ scanParallel: 2 } as AutopilotSettings).scanParallel).toBe(2);
    expect(toValues({} as AutopilotSettings).scanParallel).toBe(3);
    expect(matchPreset({ ...balanced, scanParallel: 4 })).toBe('custom');
  });
  it('validates against the limit and maps server errors', () => {
    expect(validate({ ...balanced, scanParallel: 6 }, DEFAULT_LIMITS).scanParallel).toBeTruthy();
    expect(validate({ ...balanced, scanParallel: 8 }, resolveLimits({ limits: { scanParallel: { min: 1, max: 8 } } }))).toEqual({});
    expect(mapServerErrors('scanParallel (LinkedIn search tabs at once) must be a whole number between 1 and 5').fields.scanParallel).toBeTruthy();
  });
  it('warns from 4 tabs up', () => {
    expect(riskWarnings({ ...balanced, scanParallel: 3 })).toEqual([]);
    expect(riskWarnings({ ...balanced, scanParallel: 4 }).map((w) => w.id)).toEqual(['scanTabs']);
  });
});

describe('risk warnings', () => {
  it('is quiet for balanced and when LinkedIn is off', () => {
    expect(riskWarnings(balanced)).toEqual([]);
    expect(riskWarnings({ ...PRESETS[2].values, scanSearches: 5, linkedinApplyEnabled: false, linkedinDailyCap: 40, scanParallel: 3 })).toEqual([]);
  });
  it('warns on cap, gap and the tabs+cap combination', () => {
    expect(riskWarnings({ ...balanced, linkedinDailyCap: 26 }).map((w) => w.id)).toEqual(['cap']);
    expect(riskWarnings({ ...balanced, linkedinGapMinutes: 2 }).map((w) => w.id)).toEqual(['gap']);
    expect(riskWarnings({ ...balanced, linkedinDailyCap: 30, extensionTabs: 2 }).map((w) => w.id)).toEqual(['cap', 'tabs']);
    expect(riskWarnings({ ...balanced, extensionTabs: 2 })).toEqual([]);
  });
});

describe('searches per day warning', () => {
  it('warns above 40 searches a day, but not at 40', () => {
    expect(riskWarnings({ ...balanced, scanSearches: 10, scanMaxPerDay: 5 }).map((w) => w.id)).toEqual(['searches']);
    expect(riskWarnings({ ...balanced, scanSearches: 8, scanMaxPerDay: 5 })).toEqual([]);
    expect(riskWarnings({ ...balanced, scanSearches: 20, scanMaxPerDay: 3 }).map((w) => w.id)).toEqual(['searches']);
  });
  it('still warns when LinkedIn applying is off, since scanning uses LinkedIn too', () => {
    expect(riskWarnings({ ...balanced, linkedinApplyEnabled: false, scanSearches: 20, scanMaxPerDay: 3 }).map((w) => w.id)).toEqual(['searches']);
  });
});

describe('save payload', () => {
  it('uses stored units and the exact field names', () => {
    expect(toUpdate({ ...balanced, scanGapHours: 1.5, linkedinGapMinutes: 5, extensionTabs: 2 })).toEqual({
      scanMaxPerDay: 3, scanMinGapMinutes: 90, scanMaxPages: 3, scanSearches: 5, serverApplyEnabled: true,
      linkedinApplyEnabled: true, linkedinDailyCap: 15, linkedinMinGapSeconds: 300, serverParallel: 2, extensionTabs: 2, scanParallel: 3,
    });
  });
  it('round-trips stored values', () => {
    const s = settings({ scanMinGapMinutes: 90, linkedinMinGapSeconds: 300, extensionTabs: 2 });
    const u = toUpdate(toValues(s));
    expect(u.scanMinGapMinutes).toBe(90);
    expect(u.linkedinMinGapSeconds).toBe(300);
    expect(u.extensionTabs).toBe(2);
  });
});

describe('server errors', () => {
  it('maps messages that name a field and keeps the rest', () => {
    const m = mapServerErrors('linkedinDailyCap must not be greater than 40. Something else broke.');
    expect(m.fields.linkedinDailyCap).toBeTruthy();
    expect(m.form).toBe('Something else broke.');
  });
  it('maps stored names to the displayed field', () => {
    expect(mapServerErrors('scanMinGapMinutes must not be less than 60').fields.scanGapHours).toBeTruthy();
  });
});
