import { createHash } from 'crypto';
import { EffectiveControls, resolveControls } from '../autopilot/automation-controls';

/** Limits for the browser-side LinkedIn scan. Server-controlled so they can be tuned centrally. */
export interface ScanLimits {
  maxScansPerDay: number;
  minGapMinutes: number;
  maxPagesPerSearch: number;
}

/** The classic "top pairs" cap, used when the user turns "search all combinations" off. */
export const MAX_SEARCHES = 3;
/** Upper bound on the full role x location list (the rotation walks through it). */
export const MAX_COMBINATIONS = 200;
export const MAX_JOBS_PER_POST = 100;

/** The user's scan limits (their autopilot controls; env values cap them). Without settings: the previous defaults. */
export function scanLimits(controls?: Partial<EffectiveControls> | null, env: NodeJS.ProcessEnv = process.env): ScanLimits {
  const c = resolveControls(controls, env);
  return { maxScansPerDay: c.scanMaxPerDay, minGapMinutes: c.scanMinGapMinutes, maxPagesPerSearch: c.scanMaxPages };
}

/** 'any' sends no date filter at all (LinkedIn has no "past year" option; any time is the widest it offers). */
export type PostedWithin = 'day' | 'week' | 'month' | 'any';

export interface ScanPrefs {
  roles: string[];
  locations: string[];
  workModes: string[];
  employmentTypes: string[];
  /** Legacy single level (free text); only read when experienceLevels is empty. */
  experienceLevel: string | null;
  experienceLevels?: string[];
  excludeKeywords: string[];
  postedWithin?: string | null;
  searchAllCombinations?: boolean;
  sendLevelFilter?: boolean;
}

export interface ScanSearch {
  id: string;
  label: string;
  /** The filtered LinkedIn search page. */
  url: string;
  /** Role + place + Easy Apply + 30 days only: tried automatically when the filtered page has no results. */
  relaxedUrl: string;
}

/** LinkedIn's experience filter codes: 1 intern, 2 entry, 3 associate, 4 mid-senior, 5 director, 6 executive. */
export const LEVEL_CODE: Record<string, string> = { internship: '1', entry: '2', associate: '3', mid_senior: '4', director: '5', executive: '6' };

/** Legacy free-text level ("Senior", "Mid", "Junior") to LinkedIn codes. */
export function experienceCodes(level: string | null | undefined): string[] {
  const l = (level ?? '').toLowerCase();
  if (!l) return [];
  if (/intern/.test(l)) return ['1'];
  if (/entry|junior|graduate|\bjr\b/.test(l)) return ['2'];
  if (/associate/.test(l)) return ['3'];
  if (/\b(vp|vice|executive|chief|c-level)\b/.test(l)) return ['6'];
  if (/director/.test(l)) return ['5'];
  if (/senior|\bsr\b|lead|staff|principal/.test(l)) return ['4'];
  if (/mid/.test(l)) return ['3', '4'];
  return [];
}

/** Codes for the user's chosen levels; the legacy single level is the fallback when none are chosen. */
export function levelCodes(levels: string[] | undefined, legacy?: string | null): string[] {
  const chosen = [...new Set((levels ?? []).map((l) => LEVEL_CODE[l]).filter(Boolean))];
  return (chosen.length ? chosen : experienceCodes(legacy)).sort();
}

export const WORK_MODE_CODE: Record<string, string> = { onsite: '1', remote: '2', hybrid: '3' };
export const EMPLOYMENT_CODE: Record<string, string> = { full_time: 'F', part_time: 'P', contract: 'C', internship: 'I' };

const clean = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))];

/** Role/location pairs ordered by rank (best role with best location first), so a few searches spread over both lists. */
export function rankedPairs(roles: string[], locations: string[], max = MAX_SEARCHES): Array<[string, string | null]> {
  const locs: Array<string | null> = locations.length ? locations : [null];
  const pairs: Array<{ r: number; l: number }> = [];
  for (let r = 0; r < roles.length; r++) for (let l = 0; l < locs.length; l++) pairs.push({ r, l });
  pairs.sort((a, b) => a.r + a.l - (b.r + b.l) || a.r - b.r);
  return pairs.slice(0, max).map((p) => [roles[p.r], locs[p.l]]);
}

/** Round-robin by role: first place for every role, then the second place for every role, and so on. */
export function roundRobinPairs(roles: string[], locations: string[], max = MAX_COMBINATIONS): Array<[string, string | null]> {
  const locs: Array<string | null> = locations.length ? locations : [null];
  const out: Array<[string, string | null]> = [];
  for (const l of locs) for (const r of roles) out.push([r, l]);
  return out.slice(0, max);
}

export const POSTED_WINDOWS: Record<Exclude<PostedWithin, 'any'>, string> = { day: 'r86400', week: 'r604800', month: 'r2592000' };
/** LinkedIn's "past month" window: the default when nothing is chosen. */
export const POSTED_WINDOW = POSTED_WINDOWS.month;
const postedWindow = (p: string | null | undefined): string | null =>
  p === 'any' ? null : POSTED_WINDOWS[(p as keyof typeof POSTED_WINDOWS) in POSTED_WINDOWS ? (p as keyof typeof POSTED_WINDOWS) : 'month'];

/** Spelling variants LinkedIn treats as one place: searching both just repeats the same results. */
const PLACE_ALIASES: Record<string, string> = { bangalore: 'bengaluru', bombay: 'mumbai', gurgaon: 'gurugram', calcutta: 'kolkata', madras: 'chennai' };
const placeKey = (l: string) => {
  const k = l.trim().toLowerCase();
  return PLACE_ALIASES[k] ?? k;
};

/**
 * Builds the user's LinkedIn job-search combinations: every role x every place (deduped, spelling aliases collapsed,
 * capped at 200), ordered round-robin by role so each role is covered early. Each search carries the filtered `url`
 * (Easy Apply, the posted window, the work mode when one or two are chosen, and, unless sendLevelFilter is off, the
 * chosen experience levels and job types) and a `relaxedUrl` (role + place + Easy Apply + the same posted window only) that the
 * extension opens when the filtered page has no results. With searchAllCombinations off only the top ranked pairs are
 * used. Pure. Salary is ignored (LinkedIn's salary filter is a paid-account feature).
 */
export function buildSearches(prefs: ScanPrefs, maxSearches: number = MAX_COMBINATIONS): ScanSearch[] {
  const seenRoles = new Set<string>();
  const roles = clean(prefs.roles).filter((r) => {
    const k = r.toLowerCase();
    if (seenRoles.has(k)) return false;
    seenRoles.add(k);
    return true;
  });
  const seenPlaces = new Set<string>();
  const locations = clean(prefs.locations).filter((l) => {
    const k = placeKey(l);
    if (seenPlaces.has(k)) return false;
    seenPlaces.add(k);
    return true;
  });
  const all = prefs.searchAllCombinations !== false;
  const pairs = all
    ? roundRobinPairs(roles, locations, Math.min(Math.max(1, Math.floor(maxSearches)), MAX_COMBINATIONS))
    : rankedPairs(roles.slice(0, MAX_SEARCHES), locations.slice(0, MAX_SEARCHES), Math.min(Math.max(1, Math.floor(maxSearches)), MAX_SEARCHES));

  const modes = clean(prefs.workModes).map((m) => WORK_MODE_CODE[m]).filter(Boolean);
  const sendLevel = prefs.sendLevelFilter !== false;
  const levels = sendLevel ? levelCodes(prefs.experienceLevels, prefs.experienceLevel) : [];
  const types = sendLevel ? [...new Set(clean(prefs.employmentTypes).map((t) => EMPLOYMENT_CODE[t]).filter(Boolean))] : [];

  const seen = new Set<string>();
  const out: ScanSearch[] = [];
  for (const [role, location] of pairs) {
    const q = new URLSearchParams();
    q.set('keywords', role);
    if (location) q.set('location', location);
    q.set('f_AL', 'true');
    const tpr = postedWindow(prefs.postedWithin);
    if (tpr) q.set('f_TPR', tpr);
    q.set('sortBy', 'DD');
    if (modes.length && modes.length < 3) q.set('f_WT', [...new Set(modes)].join(','));
    if (levels.length && levels.length < 6) q.set('f_E', levels.join(','));
    if (types.length && types.length < 4) q.set('f_JT', types.join(','));
    const url = `https://www.linkedin.com/jobs/search/?${q.toString()}`;
    const r = new URLSearchParams();
    r.set('keywords', role);
    if (location) r.set('location', location);
    r.set('f_AL', 'true');
    if (tpr) r.set('f_TPR', tpr); // the user's date window is a hard requirement: the fallback only drops level/type/mode
    const relaxedUrl = `https://www.linkedin.com/jobs/search/?${r.toString()}`;
    const id = createHash('sha1').update(url).digest('hex').slice(0, 12);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: location ? `${role} in ${location}` : role, url, relaxedUrl });
  }
  return out;
}

export interface ScanWindowPick {
  searches: ScanSearch[];
  /** Where this run starts (already wrapped into 0..total-1). */
  cursor: number;
  /** Where the next run starts. */
  nextCursor: number;
  total: number;
  /** Combinations already searched in this pass before this run (= cursor). */
  coveredSoFar: number;
}

/** The next `count` combinations starting at `cursor`, wrapping around. When everything fits, all of it every time. Pure. */
export function pickWindow(all: ScanSearch[], cursor: number, count: number): ScanWindowPick {
  const total = all.length;
  if (total === 0) return { searches: [], cursor: 0, nextCursor: 0, total: 0, coveredSoFar: 0 };
  const n = Math.max(1, Math.floor(count));
  const start = ((Math.floor(cursor) % total) + total) % total;
  if (total <= n) return { searches: [...all], cursor: 0, nextCursor: 0, total, coveredSoFar: 0 };
  const searches = Array.from({ length: n }, (_, i) => all[(start + i) % total]);
  return { searches, cursor: start, nextCursor: (start + n) % total, total, coveredSoFar: start };
}

/** https://www.linkedin.com/jobs/view/<id>/ for any LinkedIn job-view URL, or null for anything else. */
export function canonicalLinkedInJobUrl(raw: unknown): { id: string; url: string } | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = u.hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
  const m = u.pathname.match(/^\/jobs\/view\/(?:[A-Za-z0-9%_.-]*-)?(\d{6,15})\/?$/);
  if (!m) return null;
  return { id: m[1], url: `https://www.linkedin.com/jobs/view/${m[1]}/` };
}

export type ScanBlock = 'no_consent' | 'paused' | 'outside_hours' | 'daily_cap' | 'min_gap' | 'no_searches';

export interface ScanWindowInput {
  consented: boolean;
  autopilotPaused: boolean;
  withinActiveHours: boolean;
  hasSearches: boolean;
  /** Scan rows from the last 24 h (one per search; rows of one run share a runId). */
  recent: Array<{ runId: string; createdAt: Date }>;
  now: Date;
  limits: ScanLimits;
}

export interface ScanWindow {
  allowed: boolean;
  code: 'ok' | ScanBlock;
  reason: string;
  nextAllowedAt: Date | null;
  scansToday: number;
  lastScanAt: Date | null;
}

export const DAY_MS = 24 * 3600 * 1000;

/** May this browser start a new scan run now? Pure. */
export function evaluateScanWindow(i: ScanWindowInput): ScanWindow {
  const since = i.now.getTime() - DAY_MS;
  const rows = i.recent.filter((r) => r.createdAt.getTime() > since);
  const runs = new Map<string, Date>();
  for (const r of rows) {
    const prev = runs.get(r.runId);
    if (!prev || r.createdAt > prev) runs.set(r.runId, r.createdAt);
  }
  const scansToday = runs.size;
  const lastScanAt = rows.length ? new Date(Math.max(...rows.map((r) => r.createdAt.getTime()))) : null;
  const base = { scansToday, lastScanAt };
  const block = (code: ScanBlock, reason: string, nextAllowedAt: Date | null = null): ScanWindow => ({
    allowed: false, code, reason, nextAllowedAt, ...base,
  });

  if (!i.consented) return block('no_consent', 'Auto-apply is not turned on for this browser, so scanning is off');
  if (!i.hasSearches) return block('no_searches', 'Add job titles in Settings so there is something to search for');
  if (i.autopilotPaused) return block('paused', 'Autopilot is paused');
  if (!i.withinActiveHours) return block('outside_hours', 'Outside your active hours');
  if (lastScanAt) {
    const next = new Date(lastScanAt.getTime() + i.limits.minGapMinutes * 60_000);
    if (next > i.now) return block('min_gap', 'Scanned recently; waiting before the next scan', next);
  }
  if (scansToday >= i.limits.maxScansPerDay) {
    const oldest = Math.min(...[...runs.values()].map((d) => d.getTime()));
    return block('daily_cap', 'Daily scan limit reached', new Date(oldest + DAY_MS));
  }
  return { allowed: true, code: 'ok', reason: 'ok', nextAllowedAt: null, ...base };
}
