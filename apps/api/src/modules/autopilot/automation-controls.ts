/**
 * Per-user automation controls (scan, LinkedIn applying, server applying, parallelism). Pure: no I/O.
 * The server is the source of truth; env values (EXTENSION_SCAN_*, APPLY_CONCURRENCY) are absolute ceilings.
 */

export const CONTROL_KEYS = [
  'scanMaxPerDay',
  'scanMinGapMinutes',
  'scanMaxPages',
  'scanSearches',
  'linkedinApplyEnabled',
  'linkedinDailyCap',
  'linkedinMinGapSeconds',
  'serverApplyEnabled',
  'serverParallel',
  'extensionTabs',
  'scanParallel',
] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

export interface Range {
  min: number;
  max: number;
}

export const CONTROL_DEFAULTS = {
  scanMaxPerDay: 3,
  scanMinGapMinutes: 120,
  scanMaxPages: 3,
  scanSearches: 5,
  linkedinApplyEnabled: true,
  linkedinDailyCap: 15,
  linkedinMinGapSeconds: 240,
  serverApplyEnabled: true,
  serverParallel: 2,
  extensionTabs: 1,
  scanParallel: 3,
} as const;

export type NumericControlKey = Exclude<ControlKey, 'linkedinApplyEnabled' | 'serverApplyEnabled'>;

const USER_RANGES: Record<NumericControlKey, Range> = {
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

const ADMIN_RANGES: Partial<Record<NumericControlKey, Range>> = {
  scanMaxPerDay: { min: 1, max: 12 },
  scanSearches: { min: 1, max: 50 },
  linkedinDailyCap: { min: 0, max: 100 },
  serverParallel: { min: 1, max: 10 },
  scanParallel: { min: 1, max: 8 },
};

/** The widest range any user may have (used by the DTO); the per-user ceiling is enforced by assertControlsInRange. */
export const ABSOLUTE_RANGES: Record<NumericControlKey, Range> = Object.fromEntries(
  (Object.keys(USER_RANGES) as NumericControlKey[]).map((k) => [k, ADMIN_RANGES[k] ?? USER_RANGES[k]]),
) as Record<NumericControlKey, Range>;

/** Global worker concurrency (env APPLY_CONCURRENCY, default 4). A user's serverParallel can never exceed it. */
export function applyConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.APPLY_CONCURRENCY);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 4;
}

export interface ControlLimits extends Record<NumericControlKey, Range> {
  /** Global ceiling on simultaneous server applications; serverParallel is clamped to it at run time. */
  workerConcurrency: number;
}

export function controlLimits(isAdmin: boolean): ControlLimits {
  const out = {} as ControlLimits;
  for (const k of Object.keys(USER_RANGES) as NumericControlKey[]) {
    out[k] = { ...((isAdmin && ADMIN_RANGES[k]) || USER_RANGES[k]) };
  }
  out.workerConcurrency = applyConcurrency();
  return out;
}

const LABELS: Record<NumericControlKey, string> = {
  scanMaxPerDay: 'Scans per day',
  scanMinGapMinutes: 'Minutes between scans',
  scanMaxPages: 'Pages per search',
  scanSearches: 'Searches per scan',
  linkedinDailyCap: 'LinkedIn daily limit',
  linkedinMinGapSeconds: 'Seconds between LinkedIn applications',
  serverParallel: 'Parallel applications',
  extensionTabs: 'Browser tabs',
  scanParallel: 'LinkedIn search tabs at once',
};

/** Messages for each submitted numeric control outside the ceilings that apply to this user. Empty = all fine. */
export function controlRangeErrors(dto: Partial<Record<ControlKey, unknown>>, limits: ControlLimits): string[] {
  const errors: string[] = [];
  for (const k of Object.keys(USER_RANGES) as NumericControlKey[]) {
    const v = dto[k];
    if (v == null) continue;
    const r = limits[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < r.min || v > r.max) {
      errors.push(`${k} (${LABELS[k]}) must be a whole number between ${r.min} and ${r.max}`);
    }
  }
  return errors;
}

export interface EffectiveControls {
  scanMaxPerDay: number;
  scanMinGapMinutes: number;
  scanMaxPages: number;
  scanSearches: number;
  linkedinApplyEnabled: boolean;
  linkedinDailyCap: number;
  linkedinMinGapSeconds: number;
  serverApplyEnabled: boolean;
  serverParallel: number;
  extensionTabs: number;
  scanParallel: number;
}

const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const envNum = (v: string | undefined): number | null => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : null);

/**
 * The values to enforce for one user. A missing settings row (or missing value) falls back to the defaults, which
 * reproduce the previous hard-coded behaviour. EXTENSION_SCAN_MAX_PER_DAY / _MAX_PAGES, when set, cap the user's value.
 */
export function resolveControls(settings: Partial<Record<ControlKey, unknown>> | null | undefined, env: NodeJS.ProcessEnv = process.env): EffectiveControls {
  const s = settings ?? {};
  const num = (k: NumericControlKey): number => {
    const v = posInt(s[k]);
    const r = ABSOLUTE_RANGES[k];
    return v == null ? CONTROL_DEFAULTS[k] : Math.min(Math.max(v, r.min), r.max);
  };
  const bool = (k: 'linkedinApplyEnabled' | 'serverApplyEnabled') => (typeof s[k] === 'boolean' ? (s[k] as boolean) : CONTROL_DEFAULTS[k]);
  // Env: the fallback default when the user has no stored value, and a ceiling on what the user may have.
  const dayEnv = envNum(env.EXTENSION_SCAN_MAX_PER_DAY);
  const pageEnv = envNum(env.EXTENSION_SCAN_MAX_PAGES);
  const gapEnv = envNum(env.EXTENSION_SCAN_MIN_GAP_MINUTES);
  const dayDefault = posInt(s.scanMaxPerDay) == null && dayEnv ? dayEnv : null;
  const pageDefault = posInt(s.scanMaxPages) == null && pageEnv ? pageEnv : null;
  const gapDefault = posInt(s.scanMinGapMinutes) == null && gapEnv ? gapEnv : null;
  return {
    scanMaxPerDay: dayDefault ?? (dayEnv ? Math.min(num('scanMaxPerDay'), dayEnv) : num('scanMaxPerDay')),
    scanMinGapMinutes: gapDefault ?? num('scanMinGapMinutes'),
    scanMaxPages: Math.min(pageDefault ?? Math.min(num('scanMaxPages'), pageEnv ?? 5), 5),
    scanSearches: num('scanSearches'),
    linkedinApplyEnabled: bool('linkedinApplyEnabled'),
    linkedinDailyCap: num('linkedinDailyCap'),
    linkedinMinGapSeconds: num('linkedinMinGapSeconds'),
    serverApplyEnabled: bool('serverApplyEnabled'),
    serverParallel: Math.min(num('serverParallel'), applyConcurrency(env)),
    extensionTabs: num('extensionTabs'),
    scanParallel: num('scanParallel'),
  };
}

/** Random pause window (seconds) between two LinkedIn applications: the setting plus up to 75% more. */
export function linkedinGapWindow(minGapSeconds: number): { min: number; max: number } {
  const min = Math.max(1, Math.floor(minGapSeconds));
  return { min, max: Math.ceil(min * 1.75) };
}

/** Which control keys differ between the stored row and the update. */
export function changedControlKeys(before: Partial<Record<ControlKey, unknown>> | null | undefined, dto: Partial<Record<ControlKey, unknown>>): ControlKey[] {
  return CONTROL_KEYS.filter((k) => dto[k] !== undefined && dto[k] !== (before?.[k] ?? CONTROL_DEFAULTS[k]));
}
