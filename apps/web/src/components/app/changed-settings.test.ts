import { describe, expect, it } from 'vitest';
import type { AutopilotSettings } from '@/lib/api';
import { changedSettings, toValues } from './autopilot-form';

const loaded = {
  mode: 'full_auto', dryRun: false, minMatchScore: 60, autoApplyThreshold: 85, dailyCap: 50, companyCooldownDays: 30,
  activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5], timezone: 'Asia/Kolkata', tailorResume: true, paused: false,
  includeCompanies: [], excludeCompanies: ['Acme'], includeKeywords: [], excludeKeywords: [],
} as unknown as AutopilotSettings;

describe('changedSettings', () => {
  it('leaves the pause out when only another setting changed, so an old tab does not turn autopilot back on', () => {
    expect(changedSettings({ ...toValues(loaded), dailyCap: 20 }, loaded)).toEqual({ dailyCap: 20 });
  });

  it('sends the pause when the user switched it', () => {
    expect(changedSettings({ ...toValues(loaded), paused: true }, loaded)).toEqual({ paused: true });
  });

  it('sends changed lists and nothing when nothing changed', () => {
    expect(changedSettings({ ...toValues(loaded), excludeCompanies: 'Acme\nGlobex' }, loaded)).toEqual({ excludeCompanies: ['Acme', 'Globex'] });
    expect(changedSettings(toValues(loaded), loaded)).toEqual({});
  });
});
