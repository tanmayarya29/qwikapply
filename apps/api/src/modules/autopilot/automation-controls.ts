/**
 * Per-user automation controls (LinkedIn Easy Apply, server applying, parallelism). Pure: no I/O.
 * The server is the source of truth; APPLY_CONCURRENCY is an absolute ceiling.
 */

export const CONTROL_KEYS = [
  'linkedinOnlyMatching',
  'linkedinDailyCap',
  'linkedinMinGapSeconds',
  'serverApplyEnabled',
  'serverParallel',
] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

export interface Range {
  min: number;
  max: number;
}

export const CONTROL_DEFAULTS = {
  linkedinOnlyMatching: true,
  linkedinDailyCap: 10,
  linkedinMinGapSeconds: 240,
  serverApplyEnabled: true,
  serverParallel: 2,
} as const;

export type NumericControlKey = Exclude<ControlKey, 'linkedinOnlyMatching' | 'serverApplyEnabled'>;

const USER_RANGES: Record<NumericControlKey, Range> = {
  linkedinDailyCap: { min: 1, max: 1000 },
  linkedinMinGapSeconds: { min: 120, max: 3600 },
  serverParallel: { min: 1, max: 5 },
};

const ADMIN_RANGES: Partial<Record<NumericControlKey, Range>> = {
  serverParallel: { min: 1, max: 10 },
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
  linkedinDailyCap: 'Easy Apply daily limit',
  linkedinMinGapSeconds: 'Seconds between Easy Apply applications',
  serverParallel: 'Parallel applications',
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
  linkedinOnlyMatching: boolean;
  linkedinDailyCap: number;
  linkedinMinGapSeconds: number;
  serverApplyEnabled: boolean;
  serverParallel: number;
}

const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** The values to enforce for one user. A missing settings row (or missing value) falls back to the defaults. */
export function resolveControls(settings: Partial<Record<ControlKey, unknown>> | null | undefined, env: NodeJS.ProcessEnv = process.env): EffectiveControls {
  const s = settings ?? {};
  const num = (k: NumericControlKey): number => {
    const v = posInt(s[k]);
    const r = ABSOLUTE_RANGES[k];
    return v == null ? CONTROL_DEFAULTS[k] : Math.min(Math.max(v, r.min), r.max);
  };
  const bool = (k: 'linkedinOnlyMatching' | 'serverApplyEnabled') => (typeof s[k] === 'boolean' ? (s[k] as boolean) : CONTROL_DEFAULTS[k]);
  return {
    linkedinOnlyMatching: bool('linkedinOnlyMatching'),
    linkedinDailyCap: num('linkedinDailyCap'),
    linkedinMinGapSeconds: num('linkedinMinGapSeconds'),
    serverApplyEnabled: bool('serverApplyEnabled'),
    serverParallel: Math.min(num('serverParallel'), applyConcurrency(env)),
  };
}

/** Which control keys differ between the stored row and the update. */
export function changedControlKeys(before: Partial<Record<ControlKey, unknown>> | null | undefined, dto: Partial<Record<ControlKey, unknown>>): ControlKey[] {
  return CONTROL_KEYS.filter((k) => dto[k] !== undefined && dto[k] !== (before?.[k] ?? CONTROL_DEFAULTS[k]));
}
