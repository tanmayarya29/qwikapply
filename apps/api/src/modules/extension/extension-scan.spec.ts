import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { ExtensionScanService } from './extension-scan.service';
import { buildSearches, canonicalLinkedInJobUrl, evaluateScanWindow, levelCodes, pickWindow, scanLimits, rankedPairs, roundRobinPairs } from './linkedin-scan';

const NOW = new Date('2026-03-04T15:00:00Z'); // Wednesday, inside 9-18 UTC
const limits = { maxScansPerDay: 3, minGapMinutes: 120, maxPagesPerSearch: 3 };
const prefs = (o: any = {}) => ({
  roles: ['Software Engineer', 'Backend Engineer'], locations: ['Berlin', 'Remote'], workModes: [], employmentTypes: [],
  experienceLevel: null, excludeKeywords: [], ...o,
});
const params = (url: string) => new URL(url).searchParams;

describe('buildSearches', () => {
  it('builds every role x place combination, round-robin by role, with Easy Apply, the posted window and newest-first', () => {
    const s = buildSearches(prefs());
    expect(s).toHaveLength(4);
    expect(new Set(s.map((x) => x.id)).size).toBe(4);
    const p = params(s[0].url);
    expect(s[0].url.startsWith('https://www.linkedin.com/jobs/search/?')).toBe(true);
    expect(p.get('keywords')).toBe('Software Engineer');
    expect(p.get('location')).toBe('Berlin');
    expect(p.get('f_AL')).toBe('true');
    expect(p.get('f_TPR')).toBe('r2592000');
    expect(p.get('sortBy')).toBe('DD');
    // every role gets its first place before any role gets its second
    expect(s.map((x) => x.label)).toEqual(['Software Engineer in Berlin', 'Backend Engineer in Berlin', 'Software Engineer in Remote', 'Backend Engineer in Remote']);
  });
  it('is not capped at three: 5 roles x 4 places = 20 searches, and at most 200', () => {
    const roles = ['a', 'b', 'c', 'd', 'e'];
    expect(buildSearches(prefs({ roles, locations: ['w', 'x', 'y', 'z'] }))).toHaveLength(20);
    const many = Array.from({ length: 30 }, (_, i) => `r${i}`);
    expect(buildSearches(prefs({ roles: many, locations: many.map((m) => `l${m}`) }))).toHaveLength(200);
    expect(roundRobinPairs(many, many, 200)).toHaveLength(200);
  });
  it('searchAllCombinations=false keeps only the top ranked pairs', () => {
    const s = buildSearches(prefs({ searchAllCombinations: false }));
    expect(s.map((x) => x.label)).toEqual(['Software Engineer in Berlin', 'Software Engineer in Remote', 'Backend Engineer in Berlin']);
  });
  it('sends the chosen experience levels (f_E), job types (f_JT) and one OR work-mode filter (f_WT)', () => {
    const p = params(buildSearches(prefs({ workModes: ['remote', 'hybrid'], employmentTypes: ['full_time', 'contract'], experienceLevels: ['entry', 'internship'], salaryMin: 100000, excludeKeywords: ['intern'] }))[0].url);
    expect(p.get('f_WT')).toBe('2,3');
    expect(p.get('f_E')).toBe('1,2');
    expect(p.get('f_JT')).toBe('F,C');
    expect(p.has('salary')).toBe(false);
    expect(p.get('keywords')).toBe('Software Engineer');
  });
  it('maps every level to its LinkedIn code and falls back to the legacy single level', () => {
    expect(levelCodes(['internship', 'entry', 'associate', 'mid_senior', 'director', 'executive'])).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(levelCodes([], 'Senior')).toEqual(['4']);
    expect(levelCodes(['entry'], 'Senior')).toEqual(['2']);
    expect(params(buildSearches(prefs({ experienceLevel: 'Junior' }))[0].url).get('f_E')).toBe('2');
    expect(levelCodes([], null)).toEqual([]);
  });
  it('sendLevelFilter=false drops f_E and f_JT (but keeps the work mode)', () => {
    const p = params(buildSearches(prefs({ sendLevelFilter: false, workModes: ['remote'], experienceLevels: ['entry'], employmentTypes: ['full_time'] }))[0].url);
    expect(p.has('f_E')).toBe(false);
    expect(p.has('f_JT')).toBe(false);
    expect(p.get('f_WT')).toBe('2');
  });
  it('postedWithin maps to LinkedIn f_TPR (default month)', () => {
    const tpr = (v: any) => params(buildSearches(prefs({ postedWithin: v }))[0].url).get('f_TPR');
    expect(tpr('day')).toBe('r86400');
    expect(tpr('week')).toBe('r604800');
    expect(tpr('month')).toBe('r2592000');
    expect(tpr(undefined)).toBe('r2592000');
    expect(tpr('bogus')).toBe('r2592000');
  });
  it('postedWithin "any" sends no date filter, on the search and on its relaxed fallback', () => {
    const [s] = buildSearches(prefs({ postedWithin: 'any' }));
    expect(params(s.url).has('f_TPR')).toBe(false);
    expect(params(s.relaxedUrl).has('f_TPR')).toBe(false);
  });
  it('every search has a relaxedUrl: role + place + Easy Apply + the SAME posted window only', () => {
    const s = buildSearches(prefs({ postedWithin: 'day', workModes: ['remote'], experienceLevels: ['entry'], employmentTypes: ['full_time'] }));
    for (const x of s) {
      const r = params(x.relaxedUrl);
      expect([...r.keys()].sort()).toEqual(['f_AL', 'f_TPR', 'keywords', 'location']);
      expect(r.get('f_TPR')).toBe('r86400'); // 24 hours chosen: the fallback never widens the date
      expect(r.get('keywords')).toBe(params(x.url).get('keywords'));
      expect(r.get('location')).toBe(params(x.url).get('location'));
      expect(x.relaxedUrl.startsWith('https://www.linkedin.com/jobs/search/?')).toBe(true);
    }
  });
  it('omits the work-mode filter when every mode is selected', () => {
    expect(params(buildSearches(prefs({ workModes: ['remote', 'hybrid', 'onsite'] }))[0].url).has('f_WT')).toBe(false);
  });
  it('never searches two spellings of the same place (Bengaluru/Bangalore, Gurugram/Gurgaon)', () => {
    const s = buildSearches(prefs({ roles: ['SDE'], locations: ['Bengaluru', 'Bangalore', 'Gurugram', 'Gurgaon', 'Pune'] }));
    expect(s.map((x) => params(x.url).get('location'))).toEqual(['Bengaluru', 'Gurugram', 'Pune']);
  });
  it('works without locations and returns nothing without roles', () => {
    const s = buildSearches(prefs({ locations: [], roles: ['Designer'] }));
    expect(s).toHaveLength(1);
    expect(params(s[0].url).has('location')).toBe(false);
    expect(buildSearches(prefs({ roles: [] }))).toEqual([]);
  });
  it('dedupes repeated roles/locations (case-insensitive)', () => {
    expect(buildSearches(prefs({ roles: ['A', 'a ', 'A'], locations: ['X'] }))).toHaveLength(1);
    expect(rankedPairs(['a', 'b', 'c'], ['x', 'y', 'z'])).toHaveLength(3);
  });
});

describe('pickWindow (rotation)', () => {
  const all = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, label: `L${i}`, url: `u${i}`, relaxedUrl: `r${i}` }));
  const ids = (p: { searches: Array<{ id: string }> }) => p.searches.map((x) => x.id);
  it('takes the next N from the cursor, wrapping around, and reports where the next run starts', () => {
    const a = pickWindow(all, 0, 3);
    expect(ids(a)).toEqual(['s0', 's1', 's2']);
    expect(a).toMatchObject({ cursor: 0, nextCursor: 3, total: 7, coveredSoFar: 0 });
    const b = pickWindow(all, a.nextCursor, 3);
    expect(ids(b)).toEqual(['s3', 's4', 's5']);
    const c = pickWindow(all, b.nextCursor, 3);
    expect(ids(c)).toEqual(['s6', 's0', 's1']);
    expect(c).toMatchObject({ cursor: 6, nextCursor: 2, coveredSoFar: 6 });
  });
  it('normalises a stale cursor and returns everything when it all fits', () => {
    expect(pickWindow(all, 15, 2)).toMatchObject({ cursor: 1, nextCursor: 3 });
    expect(pickWindow(all, -1, 2)).toMatchObject({ cursor: 6, nextCursor: 1 });
    const fit = pickWindow(all.slice(0, 3), 2, 5);
    expect(ids(fit)).toEqual(['s0', 's1', 's2']);
    expect(fit).toMatchObject({ cursor: 0, nextCursor: 0, total: 3 });
    expect(pickWindow([], 4, 3)).toEqual({ searches: [], cursor: 0, nextCursor: 0, total: 0, coveredSoFar: 0 });
  });
});

describe('canonicalLinkedInJobUrl', () => {
  it('canonicalises job-view URLs', () => {
    const want = { id: '3912345678', url: 'https://www.linkedin.com/jobs/view/3912345678/' };
    expect(canonicalLinkedInJobUrl('https://www.linkedin.com/jobs/view/3912345678/?trk=abc&refId=x')).toEqual(want);
    expect(canonicalLinkedInJobUrl('https://uk.linkedin.com/jobs/view/software-engineer-at-acme-3912345678?x=1#h')).toEqual(want);
  });
  it('rejects anything else', () => {
    for (const u of [
      'http://www.linkedin.com/jobs/view/3912345678/', 'https://evil.com/jobs/view/3912345678/',
      'https://linkedin.com.evil.com/jobs/view/3912345678/', 'https://www.linkedin.com/in/someone', 'https://www.linkedin.com/jobs/search/?keywords=x',
      'https://user:pw@www.linkedin.com/jobs/view/3912345678/', 'javascript:alert(1)', 'not a url', '', 42,
    ]) expect(canonicalLinkedInJobUrl(u as any)).toBeNull();
  });
});

describe('evaluateScanWindow', () => {
  const base = { consented: true, autopilotPaused: false, withinActiveHours: true, hasSearches: true, recent: [] as any[], now: NOW, limits };
  const row = (runId: string, minutesAgo: number) => ({ runId, createdAt: new Date(NOW.getTime() - minutesAgo * 60_000) });
  it('allows a fresh window', () => expect(evaluateScanWindow(base)).toMatchObject({ allowed: true, code: 'ok', scansToday: 0 }));
  it('needs consent, searches, no pause, active hours', () => {
    expect(evaluateScanWindow({ ...base, consented: false }).code).toBe('no_consent');
    expect(evaluateScanWindow({ ...base, hasSearches: false }).code).toBe('no_searches');
    expect(evaluateScanWindow({ ...base, autopilotPaused: true }).code).toBe('paused');
    expect(evaluateScanWindow({ ...base, withinActiveHours: false }).code).toBe('outside_hours');
  });
  it('enforces the minimum gap (rows of one run count once) and reports when it ends', () => {
    const r = evaluateScanWindow({ ...base, recent: [row('r1', 30), row('r1', 31)] });
    expect(r).toMatchObject({ allowed: false, code: 'min_gap', scansToday: 1 });
    expect(r.nextAllowedAt!.getTime()).toBe(NOW.getTime() + 90 * 60_000);
    expect(evaluateScanWindow({ ...base, recent: [row('r1', 130)] }).allowed).toBe(true);
  });
  it('enforces the daily cap by distinct runs over 24 h', () => {
    const recent = [row('a', 600), row('b', 400), row('c', 200)];
    const r = evaluateScanWindow({ ...base, recent });
    expect(r).toMatchObject({ allowed: false, code: 'daily_cap', scansToday: 3 });
    expect(r.nextAllowedAt!.getTime()).toBe(NOW.getTime() - 600 * 60_000 + 24 * 3600_000);
    expect(evaluateScanWindow({ ...base, recent: [row('a', 25 * 60), ...recent.slice(1)] }).allowed).toBe(true);
  });
  it('buildSearches honours a smaller search count', () => {
    expect(buildSearches(prefs(), 1)).toHaveLength(1);
    expect(buildSearches(prefs(), 2)).toHaveLength(2);
    expect(buildSearches(prefs(), 9)).toHaveLength(4);
  });
  it('defaults and env overrides', () => {
    expect(scanLimits(null, {} as any)).toEqual(limits);
    expect(scanLimits(null, { EXTENSION_SCAN_MAX_PER_DAY: '5', EXTENSION_SCAN_MAX_PAGES: '99' } as any)).toMatchObject({ maxScansPerDay: 5, maxPagesPerSearch: 5 });
  });
});

describe('ExtensionScanService', () => {
  let prisma: any;
  let audit: any;
  let autopilot: any;
  let matching: any;
  let svc: ExtensionScanService;
  const job = (id: string, o: any = {}) => ({
    externalId: id, title: 'Software Engineer', company: 'Acme', location: 'Berlin',
    url: `https://www.linkedin.com/jobs/view/${id}/?trk=x`, isEasyApply: true, postedText: '2 days ago', ...o,
  });
  const dto = (jobs: any[], o: any = {}) => ({ searchId: 's1', runId: 'run-12345678', jobs, ...o }) as any;
  const settings = (o: any = {}) => ({
    paused: false, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5], timezone: 'UTC', excludeCompanies: [], excludeKeywords: [], ...o,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    let n = 0;
    const listings = new Map<string, any>();
    prisma = {
      extensionDevice: { findFirst: vi.fn(async () => ({ id: 'd1', autoApplyConsentedAt: new Date() })) },
      jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['Software Engineer'], locations: ['Berlin'], excludeKeywords: [], excludeCompanies: [] })) },
      extensionScan: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null), create: vi.fn(async () => ({})) },
      company: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }: any) => ({ id: `c-${data.name}`, ...data })) },
      jobListing: {
        findUnique: vi.fn(async ({ where }: any) => listings.get(where.url) ?? null),
        upsert: vi.fn(async ({ create }: any) => { const r = { id: `j${++n}`, ...create }; listings.set(create.url, r); return r; }),
      },
      autopilotSettings: { updateMany: vi.fn(async () => ({ count: 1 })) },
      application: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({ id: `a${++n}` })) },
      applicationTimeline: { create: vi.fn(async () => ({})) },
    };
    audit = { record: vi.fn(async () => undefined) };
    autopilot = { get: vi.fn(async () => settings()) };
    matching = { scoreUnscoredApplications: vi.fn(async () => ({ scored: 0 })), requestRun: vi.fn(async () => true) };
    svc = new ExtensionScanService(prisma, audit, autopilot, matching);
  });

  it('plan returns searches from saved preferences and says allowed', async () => {
    const p = await svc.plan('u1', 'd1');
    expect(p.allowed).toBe(true);
    expect(p.searches).toHaveLength(1);
    expect(p.limits).toEqual(limits);
  });
  it('plan is not allowed without the auto-apply opt-in, while paused or outside hours', async () => {
    prisma.extensionDevice.findFirst.mockResolvedValueOnce({ id: 'd1', autoApplyConsentedAt: null });
    expect((await svc.plan('u1', 'd1')).code).toBe('no_consent');
    autopilot.get.mockResolvedValueOnce(settings({ paused: true }));
    expect((await svc.plan('u1', 'd1')).code).toBe('paused');
    autopilot.get.mockResolvedValueOnce(settings({ activeHoursStart: 1, activeHoursEnd: 2 }));
    expect((await svc.plan('u1', 'd1')).code).toBe('outside_hours');
  });
  it('plan uses the user\'s scan controls and returns extensionTabs', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['A', 'B', 'C'], locations: ['X'], excludeKeywords: [], excludeCompanies: [] });
    autopilot.get.mockResolvedValue(settings({ scanSearches: 2, scanMaxPages: 5, scanMinGapMinutes: 60, scanMaxPerDay: 6, extensionTabs: 2, scanParallel: 4 }));
    const p = await svc.plan('u1', 'd1');
    expect(p.searches).toHaveLength(2);
    expect(p.limits).toEqual({ maxScansPerDay: 6, minGapMinutes: 60, maxPagesPerSearch: 5 });
    expect(p.extensionTabs).toBe(2);
    expect(p.scanParallel).toBe(4);
    // the gap and daily cap come from the user's values too
    const at = (m: number) => new Date(NOW.getTime() - m * 60_000);
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: at(90) }]);
    expect((await svc.plan('u1', 'd1')).code).toBe('ok');
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: at(30) }]);
    expect((await svc.plan('u1', 'd1')).code).toBe('min_gap');
    autopilot.get.mockResolvedValue(settings({ scanMaxPerDay: 1 }));
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: at(300) }]);
    expect((await svc.plan('u1', 'd1')).code).toBe('daily_cap');
  });
  it('plan without control values uses the defaults (5 searches per run, 3 scans/day, 120 min, 3 pages, one tab)', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], locations: ['X'], excludeKeywords: [], excludeCompanies: [] });
    const p = await svc.plan('u1', 'd1');
    expect(p.searches).toHaveLength(5);
    expect(p).toMatchObject({ totalCombinations: 7, cursor: 0, coveredSoFar: 0 });
    expect(p.limits).toEqual(limits);
    expect(p.extensionTabs).toBe(1);
    expect(p.scanParallel).toBe(3);
  });
  it('plan rotates: starts at the stored cursor, wraps, and advances the cursor only when allowed', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], locations: ['X'], excludeKeywords: [], excludeCompanies: [] });
    autopilot.get.mockResolvedValue(settings({ scanSearches: 3, scanCursor: 5 }));
    const p = await svc.plan('u1', 'd1');
    expect(p.searches.map((s) => s.label)).toEqual(['F in X', 'G in X', 'A in X']);
    expect(p).toMatchObject({ totalCombinations: 7, cursor: 5, coveredSoFar: 5 });
    expect(prisma.autopilotSettings.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', scanCursor: 5 }, data: { scanCursor: 1 } });
    // not allowed (paused, min gap, no consent): the cursor stays put
    prisma.autopilotSettings.updateMany.mockClear();
    autopilot.get.mockResolvedValue(settings({ scanSearches: 3, scanCursor: 5, paused: true }));
    expect((await svc.plan('u1', 'd1')).allowed).toBe(false);
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: new Date(NOW.getTime() - 30 * 60_000) }]);
    autopilot.get.mockResolvedValue(settings({ scanSearches: 3, scanCursor: 5 }));
    expect((await svc.plan('u1', 'd1')).code).toBe('min_gap');
    prisma.extensionDevice.findFirst.mockResolvedValueOnce({ id: 'd1', autoApplyConsentedAt: null });
    expect((await svc.plan('u1', 'd1')).code).toBe('no_consent');
    expect(prisma.autopilotSettings.updateMany).not.toHaveBeenCalled();
  });
  it('plan with advance:false (peek) never moves the cursor', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['A', 'B', 'C', 'D'], locations: ['X'], excludeKeywords: [], excludeCompanies: [] });
    autopilot.get.mockResolvedValue(settings({ scanSearches: 2, scanCursor: 0 }));
    const p = await svc.plan('u1', 'd1', { advance: false });
    expect(p.allowed).toBe(true);
    expect(p.searches).toHaveLength(2);
    expect(prisma.autopilotSettings.updateMany).not.toHaveBeenCalled();
  });
  it('plan with everything fitting in one run does not rotate', async () => {
    autopilot.get.mockResolvedValue(settings({ scanSearches: 5, scanCursor: 0 }));
    const p = await svc.plan('u1', 'd1');
    expect(p).toMatchObject({ totalCombinations: 1, cursor: 0 });
    expect(prisma.autopilotSettings.updateMany).not.toHaveBeenCalled();
  });
  it('plan sends the level filter and a relaxed fallback URL from the saved preferences', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({
      keywords: ['SDE'], locations: ['Pune'], workModes: ['remote'], employmentTypes: ['full_time'], experienceLevels: ['entry'], postedWithin: 'week',
      excludeKeywords: [], excludeCompanies: [],
    });
    const [s] = (await svc.plan('u1', 'd1')).searches;
    const q = new URL(s.url).searchParams;
    expect([q.get('f_E'), q.get('f_JT'), q.get('f_WT'), q.get('f_TPR')]).toEqual(['2', 'F', '2', 'r604800']);
    expect([...new URL(s.relaxedUrl).searchParams.keys()].sort()).toEqual(['f_AL', 'f_TPR', 'keywords', 'location']);
  });
  it('saveResults skips cards whose TITLE is senior (low limit) or names another graduating batch', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['x'], locations: [], excludeKeywords: [], excludeCompanies: [], maxYearsRequired: 1, graduationYears: [2025] });
    const r = await svc.saveResults('u1', 'd1', dto([
      job('1000000001', { title: 'Senior Software Engineer' }),
      job('1000000002', { title: 'Software Engineer - 2023 Batch' }),
      job('1000000003', { title: 'Software Engineer (2025 Batch)' }),
      job('1000000004', { title: 'Software Engineer' }),
    ]));
    expect(r).toEqual({ received: 4, created: 2, duplicates: 0, skipped: 2 });
  });
  it('saveResults refuses a card whose "company" is page furniture (regression: "0 notifications")', async () => {
    const r = await svc.saveResults('u1', 'd1', dto([
      job('1000000001', { company: '0 notifications' }),
      job('1000000002', { company: 'Skip to main content' }),
      job('1000000003', { company: 'Acme' }),
    ]));
    expect(r).toEqual({ received: 3, created: 1, duplicates: 0, skipped: 2 });
  });
  it('saveResults accepts an empty page, writes a zero-count scan row and records the diag in the audit meta', async () => {
    const diag = { visibility: 'visible', domCards: 0, embeddedCards: 0, placeholders: 0, occludableIds: 0, scrolls: 3, path: '/jobs/search/' };
    const r = await svc.saveResults('u1', 'd1', dto([], { diag }));
    expect(r).toEqual({ received: 0, created: 0, duplicates: 0, skipped: 0 });
    expect(prisma.extensionScan.create.mock.calls[0][0].data).toMatchObject({ received: 0, created: 0, runId: 'run-12345678' });
    expect(audit.record.mock.calls[0][0].meta).toMatchObject({ searchId: 's1', received: 0, diag });
    expect(matching.requestRun).not.toHaveBeenCalled();
  });
  it('saveResults keeps senior titles when no limit is set', async () => {
    const r = await svc.saveResults('u1', 'd1', dto([job('1000000001', { title: 'Senior Software Engineer' })]));
    expect(r.created).toBe(1);
  });
  it('saveResults enforces the user\'s daily cap', async () => {
    autopilot.get.mockResolvedValue(settings({ scanMaxPerDay: 1 }));
    prisma.extensionScan.findMany.mockResolvedValue([{ runId: 'old', createdAt: new Date(NOW.getTime() - 300 * 60_000) }]);
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')], { runId: undefined }))).rejects.toMatchObject({ status: 429 });
  });
  it('plan reflects the daily cap and the gap', async () => {
    const at = (m: number) => new Date(NOW.getTime() - m * 60_000);
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: at(30) }]);
    expect((await svc.plan('u1', 'd1')).code).toBe('min_gap');
    prisma.extensionScan.findMany.mockResolvedValueOnce([{ runId: 'a', createdAt: at(300) }, { runId: 'b', createdAt: at(200) }, { runId: 'c', createdAt: at(130) }]);
    expect((await svc.plan('u1', 'd1')).code).toBe('daily_cap');
  });

  it('refuses results without the device opt-in', async () => {
    prisma.extensionDevice.findFirst.mockResolvedValueOnce({ id: 'd1', autoApplyConsentedAt: null });
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')]))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.application.create).not.toHaveBeenCalled();
  });
  it('rejects non-LinkedIn URLs and mismatched ids without writing anything', async () => {
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678', { url: 'https://evil.example/jobs/view/3912345678/' })]))).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678', { url: 'https://www.linkedin.com/jobs/view/1111111111/' })]))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.jobListing.upsert).not.toHaveBeenCalled();
    expect(prisma.extensionScan.create).not.toHaveBeenCalled();
  });
  it('creates company, listing (canonical url, platform linkedin, externalId) and a matched application; audits and triggers matching', async () => {
    const r = await svc.saveResults('u1', 'd1', dto([job('3912345678')]));
    expect(r).toEqual({ received: 1, created: 1, duplicates: 0, skipped: 0 });
    expect(prisma.company.create).toHaveBeenCalledWith({ data: { name: 'Acme' } });
    expect(prisma.jobListing.upsert.mock.calls[0][0].create).toMatchObject({
      platform: 'linkedin', externalId: '3912345678', url: 'https://www.linkedin.com/jobs/view/3912345678/', description: '',
    });
    expect(prisma.application.create).toHaveBeenCalledWith({ data: { userId: 'u1', jobId: expect.any(String), status: 'matched' } });
    expect(prisma.extensionScan.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', deviceId: 'd1', runId: 'run-12345678', searchId: 's1', created: 1 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'extension.linkedin_scan', userId: 'u1' }));
    expect(matching.scoreUnscoredApplications).toHaveBeenCalledWith('u1');
    expect(matching.requestRun).toHaveBeenCalledWith('u1');
  });
  it('dedupes within the batch and against existing applications; an existing listing is reused for a new user', async () => {
    prisma.application.findUnique.mockResolvedValueOnce({ id: 'old' });
    const r = await svc.saveResults('u1', 'd1', dto([job('3912345678'), job('3912345679'), job('3912345679')]));
    expect(r).toMatchObject({ received: 3, created: 1, duplicates: 2, skipped: 0 });
    const r2 = await svc.saveResults('u2', 'd1', dto([job('3912345679')], { runId: 'run-12345678' }));
    expect(r2.created).toBe(1);
    expect(prisma.jobListing.upsert).toHaveBeenCalledTimes(2); // listing 3912345679 created once only
  });
  it('skips non-Easy-Apply jobs, excluded keywords (preferences and autopilot) and excluded companies', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['x'], locations: [], excludeKeywords: ['intern'], excludeCompanies: ['Bad Corp'] });
    autopilot.get.mockResolvedValue(settings({ excludeKeywords: ['php'] }));
    const r = await svc.saveResults('u1', 'd1', dto([
      job('1000000001', { isEasyApply: false }),
      job('1000000002', { title: 'Software Engineering Intern' }),
      job('1000000003', { title: 'PHP Developer' }),
      job('1000000004', { company: 'bad corp' }),
      job('1000000005'),
    ]));
    expect(r).toEqual({ received: 5, created: 1, duplicates: 0, skipped: 4 });
  });
  it('a new run is refused when over the daily cap or inside the gap; a run in flight may continue', async () => {
    const at = (m: number) => new Date(NOW.getTime() - m * 60_000);
    prisma.extensionScan.findMany.mockResolvedValue([{ runId: 'a', createdAt: at(300) }, { runId: 'b', createdAt: at(200) }, { runId: 'c', createdAt: at(130) }]);
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')]))).rejects.toMatchObject({ status: 429 });
    prisma.extensionScan.findMany.mockResolvedValue([{ runId: 'r0', createdAt: at(10) }]);
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')]))).rejects.toBeInstanceOf(HttpException);
    prisma.extensionScan.findFirst.mockResolvedValue({ id: 'x' }); // same runId already posted
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')]))).resolves.toMatchObject({ created: 1 });
  });
  it('refuses a new run while autopilot is paused', async () => {
    autopilot.get.mockResolvedValue(settings({ paused: true }));
    await expect(svc.saveResults('u1', 'd1', dto([job('3912345678')]))).rejects.toMatchObject({ status: 403 });
  });
  it('lastScans sums the rows of the latest run per device', async () => {
    const t = (m: number) => new Date(NOW.getTime() - m * 60_000);
    prisma.extensionScan.findMany = vi.fn(async () => [
      { deviceId: 'd1', runId: 'r2', createdAt: t(5), received: 10, created: 4, duplicates: 5, skipped: 1 },
      { deviceId: 'd1', runId: 'r2', createdAt: t(8), received: 6, created: 5, duplicates: 1, skipped: 0 },
      { deviceId: 'd1', runId: 'r1', createdAt: t(600), received: 9, created: 9, duplicates: 0, skipped: 0 },
    ]);
    const m = await svc.lastScans(['d1', 'd2']);
    expect(m.get('d1')).toEqual({ at: t(5), counts: { received: 16, created: 9, duplicates: 6, skipped: 1 } });
    expect(m.has('d2')).toBe(false);
  });
});
