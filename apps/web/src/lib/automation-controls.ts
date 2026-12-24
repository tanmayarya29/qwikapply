import type { AutomationLimits, AutopilotSettings, AutopilotUpdate } from './api';

/** The Easy Apply settings as the user sees them: minutes, not the stored seconds. */
export interface EasyApplyValues {
  dailyCap: number;
  gapMinutes: number;
  onlyMatching: boolean;
}

export const toEasyApplyValues = (s: AutopilotSettings): EasyApplyValues => ({
  dailyCap: s.linkedinDailyCap,
  gapMinutes: s.linkedinMinGapSeconds / 60,
  onlyMatching: s.linkedinOnlyMatching,
});

export const toEasyApplyUpdate = (v: EasyApplyValues): AutopilotUpdate => ({
  linkedinDailyCap: v.dailyCap,
  linkedinMinGapSeconds: v.gapMinutes * 60,
  linkedinOnlyMatching: v.onlyMatching,
});

/** What is wrong with a number field, or undefined when it is fine. */
export function rangeError(n: number, r: { min: number; max: number }): string | undefined {
  if (!Number.isFinite(n)) return 'Enter a number.';
  if (!Number.isInteger(n)) return 'Use a whole number.';
  return n < r.min || n > r.max ? `Enter ${r.min} to ${r.max}.` : undefined;
}

export const gapRange = (l: AutomationLimits) => ({ min: Math.ceil(l.linkedinMinGapSeconds.min / 60), max: Math.floor(l.linkedinMinGapSeconds.max / 60) });
