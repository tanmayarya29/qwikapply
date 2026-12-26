import { isExcludedCompany } from '../linkedin-connections/excluded-company';

/**
 * Pure autopilot policy. No I/O, no clock reads: `now` is always injected.
 */

export interface PolicySettings {
  mode: string;
  paused: boolean;
  minMatchScore: number;
  autoApplyThreshold: number;
  dailyCap: number;
  perPlatformDailyCap: unknown;
  companyCooldownDays: number;
  activeHoursStart: number;
  activeHoursEnd: number;
  /** ISO weekdays 1=Mon..7=Sun. Empty = every day. */
  activeDays: unknown;
  timezone: string;
  includeCompanies: unknown;
  excludeCompanies: unknown;
  includeKeywords: unknown;
  excludeKeywords: unknown;
}

export interface PolicyCandidate {
  matchScore: number;
  /** How the score was made. Anything but 'ai' always needs the user's approval. */
  matchSource: string;
  companyName: string;
  companyId?: string;
  title: string;
  description: string;
  platform: string;
  lastAppliedToCompanyAt?: Date | null;
}

export interface PolicyCounters {
  appliedToday: number;
  appliedTodayByPlatform: Record<string, number>;
}

export type PolicyDecision = 'apply' | 'ask_approval' | 'skip' | 'defer';

export interface PolicyResult {
  decision: PolicyDecision;
  reason: string;
  deferUntil?: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
}

function dayList(v: unknown): number[] {
  const days = Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= 1 && x <= 7) : [];
  return days.length ? days : [1, 2, 3, 4, 5, 6, 7];
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** ISO weekday 1..7 */
  weekday: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

export function isValidTimezone(tz: unknown): boolean {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function safeTz(tz: string): string {
  return isValidTimezone(tz) ? tz : 'UTC';
}

export function localParts(date: Date, tz: string): LocalParts {
  const parts: Record<string, number> = {};
  for (const p of formatter(safeTz(tz)).formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = parseInt(p.value, 10);
  }
  const hour = parts.hour === 24 ? 0 : parts.hour;
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay() || 7;
  return { year: parts.year, month: parts.month, day: parts.day, hour, minute: parts.minute, weekday };
}

/** UTC instant at which the wall clock in `tz` reads y-m-d h:00 (day/month overflow is normalised). */
export function localToInstant(y: number, m: number, d: number, h: number, tz: string): Date {
  const target = Date.UTC(y, m - 1, d, h, 0, 0);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
    const diff = target - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

function isOvernight(s: PolicySettings): boolean {
  return s.activeHoursEnd <= s.activeHoursStart;
}

/** True when `now` falls inside the configured active days/hours (in settings.timezone). */
export function isWithinActiveWindow(settings: PolicySettings, now: Date): boolean {
  const days = dayList(settings.activeDays);
  const p = localParts(now, settings.timezone);
  const prevWeekday = p.weekday === 1 ? 7 : p.weekday - 1;
  if (!isOvernight(settings)) {
    return days.includes(p.weekday) && p.hour >= settings.activeHoursStart && p.hour < settings.activeHoursEnd;
  }
  // Overnight: the window belongs to the day it starts on.
  if (p.hour >= settings.activeHoursStart && days.includes(p.weekday)) return true;
  if (p.hour < settings.activeHoursEnd && days.includes(prevWeekday)) return true;
  return false;
}

/**
 * The instant the next active window opens. Returns `now` when already inside a window.
 */
export function nextWindowStart(settings: PolicySettings, now: Date): Date {
  if (isWithinActiveWindow(settings, now)) return now;
  const days = dayList(settings.activeDays);
  const p = localParts(now, settings.timezone);
  for (let offset = 0; offset <= 8; offset++) {
    const cal = new Date(Date.UTC(p.year, p.month - 1, p.day + offset));
    const weekday = cal.getUTCDay() || 7;
    if (!days.includes(weekday)) continue;
    const start = localToInstant(
      cal.getUTCFullYear(),
      cal.getUTCMonth() + 1,
      cal.getUTCDate(),
      settings.activeHoursStart,
      settings.timezone,
    );
    if (start.getTime() > now.getTime()) return start;
  }
  return new Date(now.getTime() + DAY_MS); // unreachable with >=1 valid day
}

export function nextLocalMidnight(tz: string, now: Date): Date {
  const p = localParts(now, tz);
  return localToInstant(p.year, p.month, p.day + 1, 0, tz);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesKeyword(text: string, keyword: string): boolean {
  const kw = keyword.trim();
  if (!kw) return false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(kw)}(?![\\p{L}\\p{N}_])`, 'iu');
  return re.test(text);
}

function sameCompany(list: string[], name: string): boolean {
  const n = name.trim().toLowerCase();
  return list.some((c) => c.trim().toLowerCase() === n);
}

/**
 * Rule order (first match wins):
 *  1. paused                         -> defer (no deferUntil)
 *  2. matchScore < minMatchScore     -> skip when AI scored it, defer when only rules did (AI may see more)
 *  3. excludeCompanies               -> skip
 *  4. excludeKeywords (title/desc)   -> skip
 *  5. includeCompanies set, no match -> skip
 *  6. includeKeywords set, no match  -> skip
 *  7. company cooldown not elapsed   -> defer until it ends
 *  8. outside activeDays/Hours       -> defer until next window start
 *  9. dailyCap / per-platform cap    -> defer until next local midnight
 * 10. score not made by AI           -> ask_approval, whatever the mode
 * 11. mode: review -> ask_approval; auto_threshold -> apply if score >= autoApplyThreshold else ask_approval;
 *     full_auto -> apply; unknown modes fall back to ask_approval (safest).
 */
export function evaluateCandidate(
  settings: PolicySettings,
  candidate: PolicyCandidate,
  counters: PolicyCounters,
  now: Date,
): PolicyResult {
  if (settings.paused) return { decision: 'defer', reason: 'Autopilot is paused' };

  if (candidate.matchScore < settings.minMatchScore) {
    return {
      decision: candidate.matchSource === 'ai' ? 'skip' : 'defer',
      reason: `Match score ${candidate.matchScore} is below your minimum of ${settings.minMatchScore}`,
    };
  }

  if (isExcludedCompany(settings.excludeCompanies, candidate.companyName)) {
    return { decision: 'skip', reason: `${candidate.companyName} is on your excluded companies list` };
  }

  const haystack = `${candidate.title}\n${candidate.description ?? ''}`;
  const excluded = strList(settings.excludeKeywords).find((k) => matchesKeyword(haystack, k));
  if (excluded) return { decision: 'skip', reason: `Contains excluded keyword "${excluded}"` };

  const includeCompanies = strList(settings.includeCompanies);
  if (includeCompanies.length && !sameCompany(includeCompanies, candidate.companyName)) {
    return { decision: 'skip', reason: `${candidate.companyName} is not on your included companies list` };
  }

  const includeKeywords = strList(settings.includeKeywords);
  if (includeKeywords.length && !includeKeywords.some((k) => matchesKeyword(haystack, k))) {
    return { decision: 'skip', reason: 'Does not contain any of your included keywords' };
  }

  if (settings.companyCooldownDays > 0 && candidate.lastAppliedToCompanyAt) {
    const elapsedMs = now.getTime() - candidate.lastAppliedToCompanyAt.getTime();
    if (elapsedMs < settings.companyCooldownDays * DAY_MS) {
      const daysLeft = Math.ceil((settings.companyCooldownDays * DAY_MS - elapsedMs) / DAY_MS);
      return {
        decision: 'defer',
        deferUntil: new Date(candidate.lastAppliedToCompanyAt.getTime() + settings.companyCooldownDays * DAY_MS),
        reason: `Applied to ${candidate.companyName} recently; cooldown has ${daysLeft} day(s) left`,
      };
    }
  }

  if (!isWithinActiveWindow(settings, now)) {
    return {
      decision: 'defer',
      reason: 'Outside your active days/hours',
      deferUntil: nextWindowStart(settings, now),
    };
  }

  if (counters.appliedToday >= settings.dailyCap) {
    return {
      decision: 'defer',
      reason: `Daily cap of ${settings.dailyCap} reached`,
      deferUntil: nextLocalMidnight(settings.timezone, now),
    };
  }
  const platformCaps =
    settings.perPlatformDailyCap && typeof settings.perPlatformDailyCap === 'object'
      ? (settings.perPlatformDailyCap as Record<string, unknown>)
      : {};
  const platformCap = platformCaps[candidate.platform];
  if (typeof platformCap === 'number' && (counters.appliedTodayByPlatform[candidate.platform] ?? 0) >= platformCap) {
    return {
      decision: 'defer',
      reason: `Daily cap of ${platformCap} for ${candidate.platform} reached`,
      deferUntil: nextLocalMidnight(settings.timezone, now),
    };
  }

  if (candidate.matchSource !== 'ai') {
    return { decision: 'ask_approval', reason: 'This match was not reviewed by AI, so you approve it first' };
  }

  switch (settings.mode) {
    case 'full_auto':
      return { decision: 'apply', reason: 'Full auto mode' };
    case 'auto_threshold':
      return candidate.matchScore >= settings.autoApplyThreshold
        ? { decision: 'apply', reason: `Match score ${candidate.matchScore} meets auto-apply threshold ${settings.autoApplyThreshold}` }
        : { decision: 'ask_approval', reason: `Match score ${candidate.matchScore} is below auto-apply threshold ${settings.autoApplyThreshold}` };
    case 'review':
    default:
      return { decision: 'ask_approval', reason: 'Review mode: you approve each application' };
  }
}
