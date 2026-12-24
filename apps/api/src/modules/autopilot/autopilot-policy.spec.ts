import { describe, it, expect } from 'vitest';
import {
  evaluateCandidate,
  isValidTimezone,
  localToInstant,
  matchesKeyword,
  nextWindowStart,
  PolicyCandidate,
  PolicyCounters,
  PolicySettings,
} from './autopilot-policy';

const settings = (o: Partial<PolicySettings> = {}): PolicySettings => ({
  mode: 'full_auto',
  paused: false,
  minMatchScore: 60,
  autoApplyThreshold: 85,
  dailyCap: 10,
  perPlatformDailyCap: {},
  companyCooldownDays: 30,
  activeHoursStart: 9,
  activeHoursEnd: 18,
  activeDays: [1, 2, 3, 4, 5],
  timezone: 'UTC',
  includeCompanies: [],
  excludeCompanies: [],
  includeKeywords: [],
  excludeKeywords: [],
  ...o,
});
const cand = (o: Partial<PolicyCandidate> = {}): PolicyCandidate => ({
  matchScore: 90,
  matchSource: 'ai',
  companyName: 'Acme',
  companyId: 'c1',
  title: 'Software Engineer',
  description: 'Build things with TypeScript.',
  platform: 'greenhouse',
  lastAppliedToCompanyAt: null,
  ...o,
});
const counters = (o: Partial<PolicyCounters> = {}): PolicyCounters => ({
  appliedToday: 0,
  appliedTodayByPlatform: {},
  ...o,
});
// Wednesday 2025-06-11 12:00 UTC
const WED_NOON = new Date('2025-06-11T12:00:00Z');

describe('evaluateCandidate', () => {
  it('defers when paused, without deferUntil', () => {
    const r = evaluateCandidate(settings({ paused: true }), cand(), counters(), WED_NOON);
    expect(r.decision).toBe('defer');
    expect(r.deferUntil).toBeUndefined();
  });

  it('paused wins over a low score', () => {
    expect(evaluateCandidate(settings({ paused: true }), cand({ matchScore: 1 }), counters(), WED_NOON).decision).toBe('defer');
  });

  it('keeps a job that only rules scored low, because AI may see more', () => {
    expect(evaluateCandidate(settings(), cand({ matchScore: 45, matchSource: 'rules' }), counters(), WED_NOON).decision).toBe('defer');
  });

  it('skips below min score and allows equal', () => {
    expect(evaluateCandidate(settings(), cand({ matchScore: 59 }), counters(), WED_NOON).decision).toBe('skip');
    expect(evaluateCandidate(settings(), cand({ matchScore: 60 }), counters(), WED_NOON).decision).toBe('apply');
  });

  it('skips excluded company case-insensitively', () => {
    const r = evaluateCandidate(settings({ excludeCompanies: ['ACME'] }), cand(), counters(), WED_NOON);
    expect(r.decision).toBe('skip');
    expect(r.reason).toMatch(/excluded/);
  });

  it('skips on excluded keyword in title', () => {
    const r = evaluateCandidate(settings({ excludeKeywords: ['software'] }), cand(), counters(), WED_NOON);
    expect(r.decision).toBe('skip');
  });

  it('skips on excluded keyword in description', () => {
    expect(evaluateCandidate(settings({ excludeKeywords: ['typescript'] }), cand(), counters(), WED_NOON).decision).toBe('skip');
  });

  it('uses word boundaries for keywords', () => {
    expect(evaluateCandidate(settings({ excludeKeywords: ['java'] }), cand({ description: 'We use JavaScript' }), counters(), WED_NOON).decision).toBe('apply');
    expect(evaluateCandidate(settings({ excludeKeywords: ['java'] }), cand({ description: 'We use Java daily' }), counters(), WED_NOON).decision).toBe('skip');
  });

  it('handles keywords with regex characters', () => {
    expect(matchesKeyword('We love C++ and Go', 'c++')).toBe(true);
    expect(matchesKeyword('We love C and Go', 'c++')).toBe(false);
    expect(matchesKeyword('node.js dev', 'node.js')).toBe(true);
    expect(matchesKeyword('nodexjs dev', 'node.js')).toBe(false);
  });

  it('ignores blank keywords', () => {
    expect(matchesKeyword('anything', '  ')).toBe(false);
  });

  it('skips when includeCompanies set and company not in it', () => {
    expect(evaluateCandidate(settings({ includeCompanies: ['Globex'] }), cand(), counters(), WED_NOON).decision).toBe('skip');
    expect(evaluateCandidate(settings({ includeCompanies: ['acme'] }), cand(), counters(), WED_NOON).decision).toBe('apply');
  });

  it('skips when includeKeywords set and none match', () => {
    expect(evaluateCandidate(settings({ includeKeywords: ['rust'] }), cand(), counters(), WED_NOON).decision).toBe('skip');
    expect(evaluateCandidate(settings({ includeKeywords: ['rust', 'typescript'] }), cand(), counters(), WED_NOON).decision).toBe('apply');
  });

  it('exclude beats include', () => {
    const s = settings({ includeKeywords: ['typescript'], excludeKeywords: ['things'] });
    expect(evaluateCandidate(s, cand(), counters(), WED_NOON).decision).toBe('skip');
  });

  it('waits while the company cooldown has not elapsed', () => {
    const last = new Date(WED_NOON.getTime() - 10 * 86400000);
    const r = evaluateCandidate(settings(), cand({ lastAppliedToCompanyAt: last }), counters(), WED_NOON);
    expect(r.decision).toBe('defer');
    expect(r.deferUntil).toEqual(new Date(last.getTime() + 30 * 86400000));
    expect(r.reason).toMatch(/cooldown/);
  });

  it('allows once cooldown elapsed and when cooldown is 0', () => {
    const old = new Date(WED_NOON.getTime() - 31 * 86400000);
    expect(evaluateCandidate(settings(), cand({ lastAppliedToCompanyAt: old }), counters(), WED_NOON).decision).toBe('apply');
    const recent = new Date(WED_NOON.getTime() - 86400000);
    expect(evaluateCandidate(settings({ companyCooldownDays: 0 }), cand({ lastAppliedToCompanyAt: recent }), counters(), WED_NOON).decision).toBe('apply');
  });

  it('defers outside active hours until the next window start', () => {
    const early = new Date('2025-06-11T06:00:00Z');
    const r = evaluateCandidate(settings(), cand(), counters(), early);
    expect(r.decision).toBe('defer');
    expect(r.deferUntil).toEqual(new Date('2025-06-11T09:00:00Z'));
  });

  it('defers after hours to next day, and over a weekend to Monday', () => {
    const fri = new Date('2025-06-13T20:00:00Z');
    expect(evaluateCandidate(settings(), cand(), counters(), fri).deferUntil).toEqual(new Date('2025-06-16T09:00:00Z'));
  });

  it('end hour is exclusive', () => {
    expect(evaluateCandidate(settings(), cand(), counters(), new Date('2025-06-11T18:00:00Z')).decision).toBe('defer');
    expect(evaluateCandidate(settings(), cand(), counters(), new Date('2025-06-11T17:59:00Z')).decision).toBe('apply');
  });

  it('window check beats cap check', () => {
    const r = evaluateCandidate(settings(), cand(), counters({ appliedToday: 99 }), new Date('2025-06-11T06:00:00Z'));
    expect(r.reason).toMatch(/active/);
  });

  it('defers at daily cap until next local midnight', () => {
    const r = evaluateCandidate(settings({ dailyCap: 3 }), cand(), counters({ appliedToday: 3 }), WED_NOON);
    expect(r.decision).toBe('defer');
    expect(r.deferUntil).toEqual(new Date('2025-06-12T00:00:00Z'));
  });

  it('daily cap of 0 always defers', () => {
    expect(evaluateCandidate(settings({ dailyCap: 0 }), cand(), counters(), WED_NOON).decision).toBe('defer');
  });

  it('local midnight honours the timezone', () => {
    const s = settings({ dailyCap: 1, timezone: 'Asia/Kolkata', activeDays: [1, 2, 3, 4, 5, 6, 7], activeHoursStart: 0, activeHoursEnd: 23 });
    const now = new Date('2025-06-11T06:00:00Z'); // 11:30 IST
    const r = evaluateCandidate(s, cand(), counters({ appliedToday: 1 }), now);
    expect(r.deferUntil).toEqual(new Date('2025-06-11T18:30:00Z'));
  });

  it('defers at per-platform cap but not for other platforms', () => {
    const s = settings({ perPlatformDailyCap: { greenhouse: 2, lever: 5 } });
    const c = counters({ appliedToday: 2, appliedTodayByPlatform: { greenhouse: 2 } });
    expect(evaluateCandidate(s, cand(), c, WED_NOON).decision).toBe('defer');
    expect(evaluateCandidate(s, cand({ platform: 'lever' }), c, WED_NOON).decision).toBe('apply');
    expect(evaluateCandidate(s, cand({ platform: 'workday' }), c, WED_NOON).decision).toBe('apply');
  });

  it('mode review asks approval', () => {
    expect(evaluateCandidate(settings({ mode: 'review' }), cand({ matchScore: 99 }), counters(), WED_NOON).decision).toBe('ask_approval');
  });

  it('auto_threshold applies at/above threshold else asks', () => {
    const s = settings({ mode: 'auto_threshold' });
    expect(evaluateCandidate(s, cand({ matchScore: 85 }), counters(), WED_NOON).decision).toBe('apply');
    expect(evaluateCandidate(s, cand({ matchScore: 84 }), counters(), WED_NOON).decision).toBe('ask_approval');
  });

  it('full_auto applies', () => {
    expect(evaluateCandidate(settings({ mode: 'full_auto' }), cand({ matchScore: 61 }), counters(), WED_NOON).decision).toBe('apply');
    for (const matchSource of ['rules', 'similarity', '']) {
      for (const mode of ['full_auto', 'auto_threshold']) {
        expect(evaluateCandidate(settings({ mode }), cand({ matchScore: 95, matchSource }), counters(), WED_NOON).decision).toBe('ask_approval');
      }
    }
  });

  it('unknown mode falls back to ask_approval', () => {
    expect(evaluateCandidate(settings({ mode: 'weird' }), cand(), counters(), WED_NOON).decision).toBe('ask_approval');
  });

  it('tolerates junk JSON in settings', () => {
    const s = settings({ excludeCompanies: 'nope', activeDays: 'x', perPlatformDailyCap: null, includeKeywords: [1, null] });
    expect(evaluateCandidate(s, cand(), counters(), WED_NOON).decision).toBe('apply');
  });

  it('works with an invalid timezone by falling back to UTC', () => {
    expect(evaluateCandidate(settings({ timezone: 'Nope/Zone' }), cand(), counters(), WED_NOON).decision).toBe('apply');
  });
});

describe('overnight windows', () => {
  const night = settings({ activeHoursStart: 22, activeHoursEnd: 6, activeDays: [1, 2, 3, 4, 5, 6, 7] });
  it('is active late evening and early morning', () => {
    expect(evaluateCandidate(night, cand(), counters(), new Date('2025-06-11T23:00:00Z')).decision).toBe('apply');
    expect(evaluateCandidate(night, cand(), counters(), new Date('2025-06-12T05:59:00Z')).decision).toBe('apply');
  });
  it('is inactive mid-day and defers to 22:00', () => {
    const r = evaluateCandidate(night, cand(), counters(), WED_NOON);
    expect(r.decision).toBe('defer');
    expect(r.deferUntil).toEqual(new Date('2025-06-11T22:00:00Z'));
  });
  it('treats the early-morning tail as belonging to the previous day', () => {
    const s = settings({ activeHoursStart: 22, activeHoursEnd: 6, activeDays: [5] }); // Friday starts only
    // Sat 03:00 UTC is the tail of Friday's window
    expect(evaluateCandidate(s, cand(), counters(), new Date('2025-06-14T03:00:00Z')).decision).toBe('apply');
    // Fri 03:00 is the tail of Thursday: inactive
    expect(evaluateCandidate(s, cand(), counters(), new Date('2025-06-13T03:00:00Z')).decision).toBe('defer');
    // Sun 03:00 is the tail of Saturday: inactive
    expect(evaluateCandidate(s, cand(), counters(), new Date('2025-06-15T03:00:00Z')).decision).toBe('defer');
  });
  it('start == end is a 24h window beginning at start', () => {
    const s = settings({ activeHoursStart: 9, activeHoursEnd: 9, activeDays: [1, 2, 3, 4, 5, 6, 7] });
    expect(evaluateCandidate(s, cand(), counters(), new Date('2025-06-11T03:00:00Z')).decision).toBe('apply');
  });
});

describe('nextWindowStart', () => {
  it('returns now when inside window', () => {
    expect(nextWindowStart(settings(), WED_NOON)).toEqual(WED_NOON);
  });

  it('Asia/Kolkata: Wed 20:00 IST -> Thu 09:00 IST', () => {
    const s = settings({ timezone: 'Asia/Kolkata' });
    const now = new Date('2025-06-11T14:30:00Z'); // 20:00 IST
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-06-12T03:30:00Z'));
  });

  it('Asia/Kolkata: before start the same local day', () => {
    const s = settings({ timezone: 'Asia/Kolkata' });
    const now = new Date('2025-06-11T01:00:00Z'); // 06:30 IST
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-06-11T03:30:00Z'));
  });

  it('America/Los_Angeles (PDT): Fri evening -> Monday 09:00 PDT', () => {
    const s = settings({ timezone: 'America/Los_Angeles' });
    const now = new Date('2025-06-14T02:00:00Z'); // Fri 19:00 PDT
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-06-16T16:00:00Z'));
  });

  it('America/Los_Angeles (PST): winter offset', () => {
    const s = settings({ timezone: 'America/Los_Angeles' });
    const now = new Date('2025-01-15T04:00:00Z'); // Tue 20:00 PST
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-01-15T17:00:00Z'));
  });

  it('DST spring-forward day in Los Angeles (2025-03-09)', () => {
    const s = settings({ timezone: 'America/Los_Angeles', activeDays: [1, 2, 3, 4, 5, 6, 7] });
    const now = new Date('2025-03-09T05:00:00Z'); // Sat 21:00 PST, before the change
    // Sunday 09:00 is PDT (UTC-7) => 16:00Z
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-03-09T16:00:00Z'));
  });

  it('DST fall-back day in Los Angeles (2025-11-02)', () => {
    const s = settings({ timezone: 'America/Los_Angeles', activeDays: [1, 2, 3, 4, 5, 6, 7] });
    const now = new Date('2025-11-02T03:00:00Z'); // Sat 20:00 PDT
    // Sunday 09:00 is PST (UTC-8) => 17:00Z
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-11-02T17:00:00Z'));
  });

  it('timezone ahead of UTC changes the weekday', () => {
    const s = settings({ timezone: 'Pacific/Auckland' });
    // Wed 2025-06-11T22:00Z is Thu 10:00 NZST: inside Thursday window
    expect(nextWindowStart(s, new Date('2025-06-11T22:00:00Z'))).toEqual(new Date('2025-06-11T22:00:00Z'));
  });

  it('overnight window start time', () => {
    const s = settings({ activeHoursStart: 22, activeHoursEnd: 6, timezone: 'Asia/Kolkata', activeDays: [1, 2, 3, 4, 5, 6, 7] });
    const now = new Date('2025-06-11T06:00:00Z'); // 11:30 IST
    expect(nextWindowStart(s, now)).toEqual(new Date('2025-06-11T16:30:00Z'));
  });

  it('empty activeDays means every day', () => {
    const s = settings({ activeDays: [] });
    expect(nextWindowStart(s, new Date('2025-06-14T20:00:00Z'))).toEqual(new Date('2025-06-15T09:00:00Z'));
  });
});

describe('helpers', () => {
  it('validates timezones', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('Mars/Base')).toBe(false);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone(5)).toBe(false);
  });
  it('localToInstant round-trips', () => {
    expect(localToInstant(2025, 6, 11, 9, 'Asia/Kolkata')).toEqual(new Date('2025-06-11T03:30:00Z'));
    expect(localToInstant(2025, 6, 32, 0, 'UTC')).toEqual(new Date('2025-07-02T00:00:00Z'));
  });
});
