import { describe, it, expect } from 'vitest';
import {
  BLOCK_MESSAGES, betweenSearchesMs, buildScanProgress, coveredAfter, describeCoverage, describeScan, describeScanNext, describeSearchProgress, isSearchStalled, countNewIds, laneStartDelaysMs, mayScan, nextPageUrl, shouldContinuePaging, nextScanDelayMinutes, nextUnassigned, scanFinished, scanLaneCount, scanTimeoutMs, SCAN_SEARCH_TIMEOUT_MS, stallLimit, sumCounts, usableSearches,
} from './scan';
import { AUTO_APPLY_CONSENT_TEXT } from './types';
import type { ScanStatus } from './types';

const base = { enabled: true, scanning: false, applying: false, paused: false, manual: false };

describe('mayScan', () => {
  it('scheduled scans need the toggle, no pause, and nothing else using the background tab', () => {
    expect(mayScan(base)).toBe(true);
    expect(mayScan({ ...base, enabled: false })).toBe(false);
    expect(mayScan({ ...base, paused: true })).toBe(false);
    expect(mayScan({ ...base, applying: true })).toBe(false);
    expect(mayScan({ ...base, scanning: true })).toBe(false);
  });
  it('Scan now clears a pause but still never overlaps another run', () => {
    expect(mayScan({ ...base, paused: true, manual: true })).toBe(true);
    expect(mayScan({ ...base, applying: true, manual: true })).toBe(false);
    expect(mayScan({ ...base, scanning: true, manual: true })).toBe(false);
  });
});

describe('mayScan with extensionTabs', () => {
  it('one tab (or unknown): a scan never overlaps an application', () => {
    expect(mayScan({ ...base, applying: true, tabs: 1 })).toBe(false);
    expect(mayScan({ ...base, applying: true })).toBe(false);
    expect(mayScan({ ...base, applying: true, tabs: 1, manual: true })).toBe(false);
  });
  it('two tabs: a scan may start while an application runs, but two scans never overlap', () => {
    expect(mayScan({ ...base, applying: true, tabs: 2 })).toBe(true);
    expect(mayScan({ ...base, applying: true, tabs: 2, manual: true })).toBe(true);
    expect(mayScan({ ...base, scanning: true, tabs: 2 })).toBe(false);
    expect(mayScan({ ...base, applying: true, tabs: 2, enabled: false })).toBe(false);
  });
  it('the next scheduled scan respects a longer minimum gap', () => {
    expect(nextScanDelayMinutes(undefined)).toBe(180);
    expect(nextScanDelayMinutes(60)).toBe(180);
    expect(nextScanDelayMinutes(720)).toBe(720);
  });
});

describe('helpers', () => {
  it('pauses 8-20 s between searches', () => {
    expect(betweenSearchesMs(() => 0)).toBe(8000);
    expect(betweenSearchesMs(() => 1)).toBe(20000);
  });
  it('sums counts and words the result', () => {
    expect(sumCounts({ received: 5, created: 2, duplicates: 2, skipped: 1 }, { received: 9, created: 7, duplicates: 2, skipped: 0 })).toEqual({ received: 14, created: 9, duplicates: 4, skipped: 1 });
    expect(describeScan({ found: 14, created: 9 })).toBe('Found 14, 9 new');
    expect(describeScan(null)).toBe('Last scan: none yet');
  });
  it('every stop reason has a plain message', () => {
    for (const k of ['login_wall', 'captcha', 'unusual_activity', 'no_cards'] as const) expect(BLOCK_MESSAGES[k].length).toBeGreaterThan(20);
  });
  it('the consent text discloses background browsing of LinkedIn search pages', () => {
    expect(AUTO_APPLY_CONSENT_TEXT).toMatch(/browse LinkedIn job search pages in a background tab to find jobs for me/);
    expect(AUTO_APPLY_CONSENT_TEXT).toMatch(/submit LinkedIn Easy Apply applications for me/);
  });
});

describe('describeScanNext', () => {
  const st = (o: Partial<ScanStatus> = {}): ScanStatus => ({ enabled: true, running: false, paused: null, last: null, nextAt: null, blocked: null, ...o });
  const fmt = (t: number) => `T${t}`;
  it('covers running, off, paused, blocked and scheduled', () => {
    expect(describeScanNext(st({ running: true }), 0, fmt)).toBe('Scanning LinkedIn now');
    expect(describeScanNext(st({ enabled: false }), 0, fmt)).toBe('Scheduled scans are off');
    expect(describeScanNext(st({ paused: { reason: 'captcha', message: 'x', at: 1 } }), 0, fmt)).toBe('Next scan: waiting for you');
    expect(describeScanNext(st({ nextAt: 500, blocked: 'Outside your active hours' }), 100, fmt)).toBe('Next scan: T500 (Outside your active hours)');
    expect(describeScanNext(st({ nextAt: 500 }), 100, fmt)).toBe('Next scan: about T500');
    expect(describeScanNext(st(), 100, fmt)).toBe('Next scan: soon');
  });
});

describe('progress and coverage', () => {
  it('words one tab as "Search 7 of 20: Backend Engineer in Pune"', () => {
    const p = { index: 7, of: 20, done: 6, running: ['Backend Engineer in Pune'], label: 'Backend Engineer in Pune', relaxed: false, covered: 6, total: 40 };
    expect(describeSearchProgress(p)).toBe('Search 7 of 20: Backend Engineer in Pune');
    expect(describeSearchProgress({ ...p, relaxed: true })).toMatch(/^Search 7 of 20: Backend Engineer in Pune \(.*broader/);
  });
  it('words several tabs with the labels and how many are done', () => {
    const p = { index: 8, of: 35, done: 7, running: ['SDE in Mumbai', 'Backend Engineer in Mumbai'], label: 'SDE in Mumbai', relaxed: false, covered: 7, total: 35 };
    expect(describeSearchProgress(p)).toBe('2 tabs searching: SDE in Mumbai, Backend Engineer in Mumbai · 7 of 35 done');
    expect(describeSearchProgress({ ...p, running: ['A', 'B', 'C', 'D'] })).toBe('4 tabs searching: A, B, C, … · 7 of 35 done');
  });
  it('builds progress from the lanes that have a tab open', () => {
    const searches = [{ label: 'A' }, { label: 'B' }, { label: 'C' }];
    const run = { searches, cursor: 2, total: 10, done: 1, lanes: [{ id: 0, tabId: 5, index: 1 }, { id: 1, tabId: null, index: 2 }] };
    expect(buildScanProgress(run)).toMatchObject({ index: 2, of: 3, done: 1, running: ['B'], label: 'B', relaxed: false, covered: 3, total: 10 });
    expect(buildScanProgress({ ...run, lanes: [{ id: 1, tabId: null, index: 2 }] })?.running).toEqual(['C']);
    expect(buildScanProgress({ ...run, lanes: [{ id: 0, tabId: 5, index: 1, relaxed: true }] })?.relaxed).toBe(true);
    expect(buildScanProgress({ ...run, lanes: [] })).toBeNull();
  });
  it('counts covered combinations, wrapping to the full set', () => {
    expect(coveredAfter(10, 40, 0)).toBe(10);
    expect(coveredAfter(10, 40, 5)).toBe(15);
    expect(coveredAfter(36, 40, 5)).toBe(40);
    expect(coveredAfter(0, 0, 3)).toBe(0);
    expect(describeCoverage(12, 40)).toBe('12 of 40 search combinations covered');
  });
  it('allows a long scan more time (12 minutes minimum, 90 at most)', () => {
    expect(scanTimeoutMs(3)).toBe(12 * 60_000);
    expect(scanTimeoutMs(20)).toBe(50 * 60_000);
    expect(scanTimeoutMs(500)).toBe(180 * 60_000);
    expect(scanTimeoutMs(9, 5)).toBe(113 * 60_000);
  });
  it('accepts up to 50 LinkedIn search URLs and drops a relaxed URL that is foreign or identical', () => {
    const mk = (i: number, extra: object = {}) => ({ id: `s${i}`, label: `L${i}`, url: `https://www.linkedin.com/jobs/search/?keywords=${i}&f_E=2`, relaxedUrl: `https://www.linkedin.com/jobs/search/?keywords=${i}`, ...extra });
    expect(usableSearches(Array.from({ length: 60 }, (_, i) => mk(i)))).toHaveLength(50);
    const [a, b, c, d] = usableSearches([
      mk(1), mk(2, { relaxedUrl: 'https://evil.example/jobs/search/' }), mk(3, { relaxedUrl: mk(3).url }), mk(4, { url: 'https://evil.example/jobs/search/' }),
    ]);
    expect(a.relaxedUrl).toBeDefined();
    expect(b.relaxedUrl).toBeUndefined();
    expect(c.relaxedUrl).toBeUndefined();
    expect(d).toBeUndefined();
    expect(usableSearches(undefined)).toEqual([]);
  });
});

describe('lanes', () => {
  it('uses the plan\'s tab count, between 1 and 8, never more than the searches', () => {
    expect(scanLaneCount(undefined, 10)).toBe(1);
    expect(scanLaneCount(3, 10)).toBe(3);
    expect(scanLaneCount(3, 2)).toBe(2);
    expect(scanLaneCount(99, 50)).toBe(8);
    expect(scanLaneCount(0, 5)).toBe(1);
    expect(scanLaneCount(NaN, 5)).toBe(1);
    expect(scanLaneCount(2.9, 5)).toBe(2);
  });
  it('hands out each search once, then none', () => {
    expect(nextUnassigned(3, 5)).toBe(3);
    expect(nextUnassigned(5, 5)).toBeNull();
    expect(nextUnassigned(9, 5)).toBeNull();
  });
  it('is finished only when every search is taken and no lane is working', () => {
    expect(scanFinished(5, 5, 0)).toBe(true);
    expect(scanFinished(5, 5, 1)).toBe(false);
    expect(scanFinished(4, 5, 0)).toBe(false);
  });
  it('tolerates a stall per lane, at least two', () => {
    expect(stallLimit(1)).toBe(2);
    expect(stallLimit(2)).toBe(2);
    expect(stallLimit(5)).toBe(5);
  });
  it('starts the first lane at once and the others 3 to 8 seconds apart', () => {
    expect(laneStartDelaysMs(1)).toEqual([0]);
    expect(laneStartDelaysMs(3, () => 0)).toEqual([0, 3000, 6000]);
    expect(laneStartDelaysMs(3, () => 1)).toEqual([0, 8000, 16000]);
    const d = laneStartDelaysMs(5);
    for (let i = 1; i < d.length; i++) expect(d[i] - d[i - 1]).toBeGreaterThanOrEqual(3000);
  });
  it('flags a search that waited about three minutes', () => {
    expect(isSearchStalled(undefined, 1e9)).toBe(false);
    expect(isSearchStalled(1000, 1000 + SCAN_SEARCH_TIMEOUT_MS - 6000)).toBe(false);
    expect(isSearchStalled(1000, 1000 + SCAN_SEARCH_TIMEOUT_MS - 5000)).toBe(true);
  });
});

describe('URL paging', () => {
  const url = 'https://www.linkedin.com/jobs/search/?keywords=Engineer&f_AL=true&start=0';
  it('page 0 is the planned URL; later pages set start=25*page and keep the filters', () => {
    expect(nextPageUrl(url, 0)).toBe(url);
    const u = new URL(nextPageUrl(url, 2));
    expect(u.searchParams.get('start')).toBe('50');
    expect(u.searchParams.get('f_AL')).toBe('true');
    expect(u.searchParams.get('keywords')).toBe('Engineer');
    expect(new URL(nextPageUrl('https://www.linkedin.com/jobs/search/?keywords=a', 1)).searchParams.get('start')).toBe('25');
  });
  it('countNewIds counts ids not seen before', () => {
    expect(countNewIds([{ externalId: '1' }, { externalId: '2' }], ['1'])).toBe(1);
  });
  const base = { status: 'ok' as const, cards: [{ externalId: '2' }], seen: ['1'], page: 0, maxPages: 3 };
  it('continues after a non-empty page with new ids under the limit', () => {
    expect(shouldContinuePaging(base)).toBe(true);
  });
  it('stops at the page limit, on an empty page, with no new ids, on a relaxed retry, or when not ok', () => {
    expect(shouldContinuePaging({ ...base, page: 2 })).toBe(false);
    expect(shouldContinuePaging({ ...base, cards: [] })).toBe(false);
    expect(shouldContinuePaging({ ...base, cards: [{ externalId: '1' }] })).toBe(false);
    expect(shouldContinuePaging({ ...base, relaxed: true })).toBe(false);
    expect(shouldContinuePaging({ ...base, status: 'timeout' })).toBe(false);
    expect(shouldContinuePaging({ ...base, status: 'blocked' })).toBe(false);
  });
});
