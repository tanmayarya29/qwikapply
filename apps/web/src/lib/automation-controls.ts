import type { AutomationLimits, AutomationRange, AutopilotSettings, AutopilotUpdate } from './api';

/** Form values as the user sees them: hours and minutes, not the stored minutes and seconds. */
export interface AutomationValues {
  scanMaxPerDay: number;
  scanGapHours: number;
  scanMaxPages: number;
  scanSearches: number;
  serverApplyEnabled: boolean;
  linkedinApplyEnabled: boolean;
  linkedinDailyCap: number;
  linkedinGapMinutes: number;
  serverParallel: number;
  extensionTabs: 1 | 2;
  scanParallel: number;
}

export const DEFAULT_LIMITS: AutomationLimits = {
  scanMaxPerDay: { min: 1, max: 6 },
  scanMinGapMinutes: { min: 60, max: 720 },
  scanMaxPages: { min: 1, max: 5 },
  scanSearches: { min: 1, max: 20 },
  linkedinDailyCap: { min: 0, max: 40 },
  linkedinMinGapSeconds: { min: 120, max: 1800 },
  serverParallel: { min: 1, max: 5 },
  extensionTabs: { min: 1, max: 2 },
  scanParallel: { min: 1, max: 5 },
};

export const hoursToMinutes = (h: number) => Math.round(h * 60);
export const minutesToHours = (m: number) => m / 60;
export const minutesToSeconds = (m: number) => Math.round(m * 60);
export const secondsToMinutes = (s: number) => s / 60;

export type PresetId = 'gentle' | 'balanced' | 'fast';
export const PRESETS: { id: PresetId; title: string; body: string; values: AutomationValues }[] = [
  {
    id: 'gentle', title: 'Gentle', body: 'Slow and careful. Lowest chance of LinkedIn noticing.',
    values: { scanMaxPerDay: 2, scanGapHours: 4, scanMaxPages: 2, scanSearches: 3, serverApplyEnabled: true, linkedinApplyEnabled: true, linkedinDailyCap: 8, linkedinGapMinutes: 8, serverParallel: 1, extensionTabs: 1, scanParallel: 1 },
  },
  {
    id: 'balanced', title: 'Balanced', body: 'The default. A good mix of speed and safety.',
    values: { scanMaxPerDay: 3, scanGapHours: 2, scanMaxPages: 3, scanSearches: 5, serverApplyEnabled: true, linkedinApplyEnabled: true, linkedinDailyCap: 15, linkedinGapMinutes: 4, serverParallel: 2, extensionTabs: 1, scanParallel: 3 },
  },
  {
    id: 'fast', title: 'Fast', body: 'More, sooner. Higher chance LinkedIn limits your account.',
    values: { scanMaxPerDay: 5, scanGapHours: 1, scanMaxPages: 5, scanSearches: 10, serverApplyEnabled: true, linkedinApplyEnabled: true, linkedinDailyCap: 25, linkedinGapMinutes: 2, serverParallel: 4, extensionTabs: 2, scanParallel: 5 },
  },
];

const DEFAULTS = PRESETS[1].values;

/** Merge the API's limits over the built-in ranges. */
/** Server ranges (any may be missing) merged over the built-in defaults, so every range is always present. */
export function resolveLimits(s?: { limits?: Partial<AutomationLimits> } | null): AutomationLimits {
  const out: AutomationLimits = { ...DEFAULT_LIMITS };
  const l = s?.limits;
  if (l) for (const k of Object.keys(out) as (keyof AutomationLimits)[]) {
    const r = l[k];
    if (r && Number.isFinite(r.min) && Number.isFinite(r.max)) out[k] = { min: r.min, max: r.max };
  }
  return out;
}

export function toValues(s: AutopilotSettings): AutomationValues {
  const d = DEFAULTS;
  return {
    scanMaxPerDay: s.scanMaxPerDay ?? d.scanMaxPerDay,
    scanGapHours: s.scanMinGapMinutes != null ? minutesToHours(s.scanMinGapMinutes) : d.scanGapHours,
    scanMaxPages: s.scanMaxPages ?? d.scanMaxPages,
    scanSearches: s.scanSearches ?? d.scanSearches,
    serverApplyEnabled: s.serverApplyEnabled ?? d.serverApplyEnabled,
    linkedinApplyEnabled: s.linkedinApplyEnabled ?? d.linkedinApplyEnabled,
    linkedinDailyCap: s.linkedinDailyCap ?? d.linkedinDailyCap,
    linkedinGapMinutes: s.linkedinMinGapSeconds != null ? secondsToMinutes(s.linkedinMinGapSeconds) : d.linkedinGapMinutes,
    serverParallel: s.serverParallel ?? d.serverParallel,
    extensionTabs: s.extensionTabs === 2 ? 2 : 1,
    scanParallel: s.scanParallel ?? d.scanParallel,
  };
}

/** The PUT /autopilot body: stored units (minutes, seconds), whole numbers. */
export function toUpdate(v: AutomationValues): AutopilotUpdate {
  return {
    scanMaxPerDay: Math.round(v.scanMaxPerDay),
    scanMinGapMinutes: hoursToMinutes(v.scanGapHours),
    scanMaxPages: Math.round(v.scanMaxPages),
    scanSearches: Math.round(v.scanSearches),
    serverApplyEnabled: v.serverApplyEnabled,
    linkedinApplyEnabled: v.linkedinApplyEnabled,
    linkedinDailyCap: Math.round(v.linkedinDailyCap),
    linkedinMinGapSeconds: minutesToSeconds(v.linkedinGapMinutes),
    serverParallel: Math.round(v.serverParallel),
    extensionTabs: v.extensionTabs,
    scanParallel: Math.round(v.scanParallel),
  };
}

const eq = (a: number, b: number) => Math.abs(a - b) < 1e-9;
export function matchPreset(v: AutomationValues): PresetId | 'custom' {
  for (const p of PRESETS) {
    const x = p.values;
    if (
      eq(v.scanMaxPerDay, x.scanMaxPerDay) && eq(v.scanGapHours, x.scanGapHours) && eq(v.scanMaxPages, x.scanMaxPages) &&
      eq(v.scanSearches, x.scanSearches) && v.serverApplyEnabled === x.serverApplyEnabled &&
      v.linkedinApplyEnabled === x.linkedinApplyEnabled && eq(v.linkedinDailyCap, x.linkedinDailyCap) &&
      eq(v.linkedinGapMinutes, x.linkedinGapMinutes) && eq(v.serverParallel, x.serverParallel) && v.extensionTabs === x.extensionTabs &&
      eq(v.scanParallel, x.scanParallel)
    ) return p.id;
  }
  return 'custom';
}

/** Presets are authored for normal accounts; clamp so a lower ceiling never produces an out-of-range fill. */
export function clampToLimits(v: AutomationValues, l: AutomationLimits): AutomationValues {
  const c = (n: number, r: AutomationRange) => Math.min(r.max, Math.max(r.min, n));
  return {
    ...v,
    scanMaxPerDay: c(v.scanMaxPerDay, l.scanMaxPerDay),
    scanGapHours: minutesToHours(c(hoursToMinutes(v.scanGapHours), l.scanMinGapMinutes)),
    scanMaxPages: c(v.scanMaxPages, l.scanMaxPages),
    scanSearches: c(v.scanSearches, l.scanSearches),
    linkedinDailyCap: c(v.linkedinDailyCap, l.linkedinDailyCap),
    linkedinGapMinutes: secondsToMinutes(c(minutesToSeconds(v.linkedinGapMinutes), l.linkedinMinGapSeconds)),
    serverParallel: c(v.serverParallel, l.serverParallel),
    extensionTabs: c(v.extensionTabs, l.extensionTabs) >= 2 ? 2 : 1,
    scanParallel: c(v.scanParallel, l.scanParallel),
  };
}

export type FieldName = keyof AutomationValues;

/** Per-field error messages for out-of-range or non-whole values (empty object when valid). */
export function validate(v: AutomationValues, l: AutomationLimits): Partial<Record<FieldName, string>> {
  const errs: Partial<Record<FieldName, string>> = {};
  const whole = (f: FieldName, n: number, r: AutomationRange, unit = '') => {
    if (!Number.isFinite(n)) errs[f] = 'Enter a number.';
    else if (!Number.isInteger(n)) errs[f] = 'Use a whole number.';
    else if (n < r.min || n > r.max) errs[f] = `Enter ${r.min} to ${r.max}${unit}.`;
  };
  whole('scanMaxPerDay', v.scanMaxPerDay, l.scanMaxPerDay);
  whole('scanMaxPages', v.scanMaxPages, l.scanMaxPages);
  whole('scanSearches', v.scanSearches, l.scanSearches);
  whole('linkedinDailyCap', v.linkedinDailyCap, l.linkedinDailyCap);
  whole('serverParallel', v.serverParallel, l.serverParallel);
  whole('scanParallel', v.scanParallel, l.scanParallel);

  const gMin = hoursToMinutes(v.scanGapHours);
  const gr = l.scanMinGapMinutes;
  if (!Number.isFinite(v.scanGapHours)) errs.scanGapHours = 'Enter a number.';
  else if (gMin % 30 !== 0) errs.scanGapHours = 'Use steps of half an hour (1, 1.5, 2…).';
  else if (gMin < gr.min || gMin > gr.max) errs.scanGapHours = `Enter ${minutesToHours(gr.min)} to ${minutesToHours(gr.max)} hours.`;

  const lMin = v.linkedinGapMinutes;
  const lr = l.linkedinMinGapSeconds;
  if (!Number.isFinite(lMin)) errs.linkedinGapMinutes = 'Enter a number.';
  else if (!Number.isInteger(lMin)) errs.linkedinGapMinutes = 'Use whole minutes.';
  else if (lMin * 60 < lr.min || lMin * 60 > lr.max) errs.linkedinGapMinutes = `Enter ${secondsToMinutes(lr.min)} to ${secondsToMinutes(lr.max)} minutes.`;
  return errs;
}

export interface RiskWarning { id: string; text: string }
/** Non-blocking cautions for values that make LinkedIn more likely to restrict the account. */
export const MAX_SEARCHES_PER_DAY = 40;
export function riskWarnings(v: AutomationValues): RiskWarning[] {
  const out: RiskWarning[] = [];
  if (v.scanSearches * v.scanMaxPerDay > MAX_SEARCHES_PER_DAY) out.push({ id: 'searches', text: 'That’s a lot of LinkedIn searches a day; LinkedIn may limit accounts that search too much.' });
  if (v.scanParallel >= 4) out.push({ id: 'scanTabs', text: 'Many LinkedIn tabs at once looks less like a person browsing; LinkedIn may show a security check.' });
  if (!v.linkedinApplyEnabled) return out;
  if (v.linkedinDailyCap > 25) out.push({ id: 'cap', text: 'More than 25 LinkedIn applications a day can get an account restricted.' });
  if (v.linkedinGapMinutes < 3) out.push({ id: 'gap', text: 'Waiting under 3 minutes between LinkedIn applications looks robotic to LinkedIn.' });
  if (v.extensionTabs === 2 && v.linkedinDailyCap > 25) out.push({ id: 'tabs', text: 'Two LinkedIn tabs together with a high daily limit is the riskiest combination.' });
  return out;
}

const FIELD_HINTS: [FieldName, RegExp][] = [
  ['scanMaxPerDay', /scanMaxPerDay/i], ['scanGapHours', /scanMinGapMinutes/i], ['scanMaxPages', /scanMaxPages/i],
  ['scanSearches', /scanSearches/i], ['linkedinDailyCap', /linkedinDailyCap/i], ['linkedinGapMinutes', /linkedinMinGapSeconds/i],
  ['serverParallel', /serverParallel/i], ['extensionTabs', /extensionTabs/i], ['scanParallel', /scanParallel/i],
];
/** Map an API 400 message (which names the offending field) to form fields. Unmatched text returns under `form`. */
export function mapServerErrors(message: string): { fields: Partial<Record<FieldName, string>>; form?: string } {
  const fields: Partial<Record<FieldName, string>> = {};
  const rest: string[] = [];
  for (const part of message.split(/(?<=\.)\s+|;\s*/).filter(Boolean)) {
    const hit = FIELD_HINTS.find(([, re]) => re.test(part));
    if (hit) fields[hit[0]] = 'The server says this value is outside the allowed range.';
    else rest.push(part);
  }
  return { fields, form: rest.length ? rest.join(' ') : undefined };
}
