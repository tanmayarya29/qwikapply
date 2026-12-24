import type { ScanBlockReason, ScanCounts, ScanLane, ScanPageResult, ScanPlanSearch, ScanProgress, ScanStatus } from './types';

export const SCAN_ENABLED_KEY = 'scanEnabled';
export const SCAN_RUN_KEY = 'scanRun';
export const SCAN_PAUSED_KEY = 'scanPaused';
export const SCAN_LAST_KEY = 'scanLast';
export const SCAN_NEXT_KEY = 'scanNextAt';
export const SCAN_LIMITS_KEY = 'scanLimits';
export const SCAN_BLOCKED_KEY = 'scanBlocked';
export const SCAN_COVERAGE_KEY = 'scanCoverage';
export const SCAN_ALARM = 'qwikapply-scan';
export const SCAN_WATCHDOG = 'qwikapply-scan-watchdog';
/** Periodic (every minute) check that no lane's search has gone without an answer for SCAN_SEARCH_TIMEOUT_MS. */
export const SCAN_SEARCH_WATCHDOG = 'qwikapply-scan-search-watchdog';
export const SCAN_SEARCH_TIMEOUT_MS = 3 * 60 * 1000;
export const MAX_SCAN_LANES = 8;

/** Tabs to run at once: the plan's setting (1 when absent), at most 8, never more than there are searches. */
export function scanLaneCount(requested: number | undefined, searchCount: number): number {
  const want = typeof requested === 'number' && Number.isFinite(requested) ? Math.floor(requested) : 1;
  return Math.max(1, Math.min(Math.max(1, want), MAX_SCAN_LANES, searchCount));
}

/** The next search nobody has taken yet, or null when every search is assigned. */
export function nextUnassigned(nextIndex: number, searchCount: number): number | null {
  return nextIndex >= 0 && nextIndex < searchCount ? nextIndex : null;
}

/** The scan is over when every search is assigned and no tab is still working. */
export function scanFinished(nextIndex: number, searchCount: number, activeLanes: number): boolean {
  return activeLanes <= 0 && nextUnassigned(nextIndex, searchCount) === null;
}

/** The scan gives up once this many searches got no answer from the page (more tabs tolerate a few more). */
export function stallLimit(laneCount: number): number {
  return Math.max(2, laneCount);
}

/** Delays (ms from scan start) before each lane opens its tab: the first at once, the others a random 3-8 s after the previous. */
export function laneStartDelaysMs(count: number, rand: () => number = Math.random): number[] {
  const out: number[] = [];
  let at = 0;
  for (let k = 0; k < count; k++) {
    out.push(k === 0 ? 0 : (at += Math.round(3_000 + rand() * 5_000)));
  }
  return out;
}

/** Has this search been waiting for the page reader long enough to be skipped? */
export function isSearchStalled(searchStartedAt: number | undefined, now: number): boolean {
  return !!searchStartedAt && now - searchStartedAt >= SCAN_SEARCH_TIMEOUT_MS - 5_000;
}

/** The popup's progress for a run, or null when no tab is working. */
export function buildScanProgress(run: { searches: { label: string }[]; lanes: ScanLane[]; done: number; cursor: number; total: number }): ScanProgress | null {
  if (!run.lanes.length) return null;
  const open = run.lanes.filter((l) => l.tabId != null);
  const shown = open.length ? open : run.lanes;
  const running = shown.map((l) => run.searches[l.index]?.label).filter((x): x is string => !!x);
  if (!running.length) return null;
  return {
    index: Math.min(run.done + 1, run.searches.length),
    of: run.searches.length,
    done: run.done,
    running,
    label: running[0],
    relaxed: run.lanes.some((l) => !!l.relaxed),
    covered: coveredAfter(run.cursor, run.total, run.done),
    total: run.total,
  };
}
/** Scheduled scans: about every 3 hours while the toggle is on (the server's gap and daily cap still apply; a longer gap wins). */
export const SCAN_PERIOD_MINUTES = 180;
/** Minutes until the next scheduled scan: the period, or the user's minimum gap when that is longer. */
export function nextScanDelayMinutes(minGapMinutes?: number | null): number {
  return Math.max(SCAN_PERIOD_MINUTES, minGapMinutes ?? 0);
}
/** A whole scan may not take longer than this (12 minutes, more for many searches); after it the worker closes the tab. */
export const SCAN_TIMEOUT_MS = 12 * 60 * 1000;
/** Whole-scan limit: about 2.5 minutes per results page a lane reads (`searches` x pages), 12 minutes to 3 hours. */
export function scanTimeoutMs(searches: number, pagesPerSearch = 1): number {
  const pages = Math.max(0, searches) * Math.max(1, pagesPerSearch);
  return Math.min(Math.max(12, Math.ceil(pages * 2.5)), 180) * 60 * 1000;
}
/** Plan searches the scanner may open: https LinkedIn job-search URLs only (the relaxed one too, or it is dropped). */
const SEARCH_URL_RE = /^https:\/\/www\.linkedin\.com\/jobs\/search\//;
export const MAX_SEARCHES_PER_RUN = 50;
export function usableSearches(searches: ScanPlanSearch[] | undefined): ScanPlanSearch[] {
  return (searches ?? [])
    .filter((x) => x && SEARCH_URL_RE.test(x.url))
    .slice(0, MAX_SEARCHES_PER_RUN)
    .map((x) => (x.relaxedUrl && SEARCH_URL_RE.test(x.relaxedUrl) && x.relaxedUrl !== x.url ? x : { ...x, relaxedUrl: undefined }));
}

/**
 * Should the broader fallback page be read? Only when the filtered page produced no cards at all because it is empty
 * (or its list was not recognisable), never after a sign-in wall / captcha / unusual-activity stop or a stall, and
 * only once per search.
 */
export function shouldRetryRelaxed(search: { url: string; relaxedUrl?: string }, result: ScanPageResult, alreadyRelaxed: boolean): boolean {
  if (alreadyRelaxed || !search.relaxedUrl || search.relaxedUrl === search.url) return false;
  if (result.cards.length) return false;
  if (result.status === 'ok') return true;
  return result.status === 'blocked' && result.reason === 'no_cards';
}

/** LinkedIn shows 25 results per page; page N starts at `start=25*N`. */
export const SCAN_PAGE_SIZE = 25;

/** The search URL for a 0-based results page. Page 0 is the URL as planned; later pages set `start`. */
export function nextPageUrl(url: string, page: number): string {
  if (page <= 0) return url;
  const u = new URL(url);
  u.searchParams.set('start', String(SCAN_PAGE_SIZE * page));
  return u.toString();
}

/** How many of these cards have an id not seen on earlier pages of the same search. */
export function countNewIds(cards: { externalId: string }[], seen: Iterable<string>): number {
  const s = new Set(seen);
  return cards.filter((c) => !s.has(c.externalId)).length;
}

/**
 * Read the next results page? Only after a normal, non-empty page that brought at least one new job, while under the
 * page limit. A relaxed (broader) retry is a single page.
 */
export function shouldContinuePaging(p: { status: ScanPageResult['status']; cards: { externalId: string }[]; seen: Iterable<string>; page: number; maxPages: number; relaxed?: boolean }): boolean {
  if (p.status !== 'ok' || p.relaxed) return false;
  if (p.page + 1 >= p.maxPages) return false;
  return p.cards.length > 0 && countNewIds(p.cards, p.seen) > 0;
}

/** Combinations covered once `done` searches of a run that started at `cursor` have finished. */
export function coveredAfter(cursor: number, total: number, done: number): number {
  if (total <= 0) return 0;
  return cursor + done >= total ? total : cursor + done;
}

/** One tab: "Search 7 of 20: Backend Engineer in Pune". Several: "3 tabs searching: A, B, C · 7 of 20 done". */
export function describeSearchProgress(p: ScanProgress): string {
  const running = p.running?.length ? p.running : [p.label];
  if (running.length <= 1) return `Search ${p.index} of ${p.of}: ${running[0]}${p.relaxed ? ' (no results, trying a broader search)' : ''}`;
  const shown = running.slice(0, 3).join(', ');
  return `${running.length} tabs searching: ${shown}${running.length > 3 ? ', …' : ''} · ${p.done ?? p.index - 1} of ${p.of} done`;
}

/** "12 of 40 combinations covered" */
export function describeCoverage(covered: number, total: number): string {
  return total > 0 ? `${covered} of ${total} search combinations covered` : 'No search combinations yet';
}
export const MAX_CARDS_PER_POST = 100;

export const BLOCK_MESSAGES: Record<ScanBlockReason, string> = {
  login_wall: 'LinkedIn asked for a sign-in. Sign in to LinkedIn in this browser, then press Scan now.',
  captcha: 'LinkedIn showed a security check. Solve it yourself in LinkedIn, then press Scan now.',
  unusual_activity: 'LinkedIn reported unusual activity. Scanning is paused; wait a while before pressing Scan now.',
  no_cards: 'The LinkedIn page looked different than expected, so scanning stopped. Press Scan now to try once more.',
};

/** May a scan start now? Local rules only; the server applies the day cap, gap and active hours on top. */
export function mayScan(s: { enabled: boolean; paused: boolean; scanning: boolean; applying: boolean; manual: boolean; tabs?: number }): boolean {
  if (s.scanning) return false;
  if (s.applying && s.tabs !== 2) return false; // one tab: never overlap an application; two tabs: each keeps its own lock
  if (s.manual) return true; // "Scan now" clears a pause itself
  return s.enabled && !s.paused;
}

/** Random pause (ms) between two searches of one scan. */
export function betweenSearchesMs(rand: () => number = Math.random): number {
  return Math.round(8_000 + rand() * 12_000);
}

export function sumCounts(a: ScanCounts, b: ScanCounts): ScanCounts {
  return { received: a.received + b.received, created: a.created + b.created, duplicates: a.duplicates + b.duplicates, skipped: a.skipped + b.skipped };
}

/** "Found 14, 9 new" */
export function describeScan(last: { found: number; created: number; message?: string } | null): string {
  if (!last) return 'Last scan: none yet';
  return `Found ${last.found}, ${last.created} new${last.message ? ` (${last.message})` : ''}`;
}

/** The popup's "next scan" line. */
export function describeScanNext(s: ScanStatus, now: number, fmt: (ts: number) => string): string {
  if (s.running) return 'Scanning LinkedIn now';
  if (!s.enabled) return 'Scheduled scans are off';
  if (s.paused) return 'Next scan: waiting for you';
  const when = s.nextAt && s.nextAt > now ? fmt(s.nextAt) : null;
  if (s.blocked) return `Next scan: ${when ?? 'later'} (${s.blocked})`;
  return when ? `Next scan: about ${when}` : 'Next scan: soon';
}
