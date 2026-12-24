import {
  AutoInfo, AutoStatus, BgRequest, BgResponse, DEFAULT_API_BASE, EasyApplyResult, ResumeFile, ScanCounts, ScanLane, ScanLimits, ScanPageResult, ScanPlan, ScanPlanSearch, ScanStatus, Task,
} from '../shared/types';
import {
  BLOCK_MESSAGES, MAX_CARDS_PER_POST, SCAN_ALARM, SCAN_BLOCKED_KEY, SCAN_ENABLED_KEY, SCAN_LAST_KEY, SCAN_NEXT_KEY, SCAN_PAUSED_KEY,
  SCAN_COVERAGE_KEY, SCAN_LIMITS_KEY, SCAN_PERIOD_MINUTES, SCAN_RUN_KEY, SCAN_SEARCH_WATCHDOG, SCAN_TIMEOUT_MS, SCAN_WATCHDOG, betweenSearchesMs, buildScanProgress, countNewIds, coveredAfter, isSearchStalled, laneStartDelaysMs, mayScan,
  nextPageUrl, shouldContinuePaging, nextScanDelayMinutes, nextUnassigned, scanFinished, scanLaneCount, scanTimeoutMs, shouldRetryRelaxed, stallLimit, sumCounts, usableSearches,
} from '../shared/scan';
import { buildLinkBody } from '../shared/link';
import { closeWorkTab, openWorkTab } from './work-window';
import {
  AUTO_ALARM, AUTO_ENABLED_KEY, EXT_TABS_KEY, AUTO_INFO_KEY, AUTO_LAST_KEY, AUTO_NEXT_KEY, AUTO_PAUSED_KEY, AUTO_RUN_KEY, AUTO_WATCHDOG,
  RUN_TIMEOUT_MS, gapMs, mayOverlap, mayStart, pickNextTask, reconcileEnabled, setServerAutoConsent, tabsFrom,
} from '../shared/auto';

const TOKEN_KEY = 'deviceToken';
const BASE_KEY = 'apiBase';

async function store() {
  const s = await chrome.storage.local.get([TOKEN_KEY, BASE_KEY]);
  return { token: (s[TOKEN_KEY] as string | undefined) ?? null, apiBase: ((s[BASE_KEY] as string | undefined) ?? DEFAULT_API_BASE).replace(/\/+$/, '') };
}

async function apiRaw(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<Response> {
  const { token, apiBase } = await store();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.auth !== false) {
    if (!token) throw new Error('Not linked');
    headers.Authorization = `Device ${token}`;
  }
  const res = await fetch(`${apiBase}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 401 && init.auth !== false) {
    await chrome.storage.local.remove(TOKEN_KEY); // revoked from the web app
    throw new Error('This browser was unlinked. Link it again from QwikApply.');
  }
  return res;
}

async function api(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) {
  const res = await apiRaw(path, init);
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const m = json?.message;
    throw new Error(Array.isArray(m) ? m.join(', ') : m || `Request failed (${res.status})`);
  }
  return json;
}

// ------------------------------------------------------------------ automatic Easy Apply runner

interface AutoRun {
  applicationId: string;
  title: string;
  company: string;
  tabId: number | null;
  /** The work window the tab lives in, when it has its own. */
  windowId?: number;
  startedAt: number;
  submitAttempted: boolean;
  reinjects: number;
}

const getLocal = async <T>(key: string): Promise<T | undefined> => (await chrome.storage.local.get(key))[key] as T | undefined;
const setLocal = (o: Record<string, unknown>) => chrome.storage.local.set(o);
const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let starting = false;

/** The server's extensionTabs control, remembered so the lock rules know it between server calls. */
async function rememberTabs(v: unknown) {
  await setLocal({ [EXT_TABS_KEY]: tabsFrom(v) });
}
const overlapAllowed = async () => mayOverlap(await getLocal<number>(EXT_TABS_KEY));

async function autoStatus(): Promise<AutoStatus> {
  const [enabled, paused, run, last, info, nextAt] = await Promise.all([
    getLocal<boolean>(AUTO_ENABLED_KEY),
    getLocal<boolean>(AUTO_PAUSED_KEY),
    getLocal<AutoRun>(AUTO_RUN_KEY),
    getLocal<AutoStatus['last']>(AUTO_LAST_KEY),
    getLocal<AutoInfo>(AUTO_INFO_KEY),
    getLocal<number>(AUTO_NEXT_KEY),
  ]);
  return {
    enabled: !!enabled,
    paused: !!paused,
    running: run ? { applicationId: run.applicationId, title: run.title, company: run.company } : null,
    last: last ?? null,
    info: info ?? null,
    nextRunAt: nextAt ?? null,
  };
}

/** Server state of the auto-apply opt-in wins over the local toggle. */
async function syncAutoFromTasks(auto: AutoInfo | undefined) {
  const next = reconcileEnabled(await getLocal<boolean>(AUTO_ENABLED_KEY), auto?.autoApplyConsented);
  if (next === null) return;
  await setLocal({ [AUTO_ENABLED_KEY]: next, ...(next ? { [AUTO_PAUSED_KEY]: false } : {}) });
  await ensureAlarm();
}

async function syncAutoFromServer() {
  try {
    const { token } = await store();
    if (!token) return;
    const data = await api('/extension/tasks');
    if (data?.auto) {
      await setLocal({ [AUTO_INFO_KEY]: data.auto });
      await rememberTabs(data.auto.extensionTabs);
    }
    await syncAutoFromTasks(data?.auto);
  } catch {
    /* offline: keep local state */
  }
}

async function ensureAlarm() {
  const [enabled, scanOn] = await Promise.all([getLocal<boolean>(AUTO_ENABLED_KEY), getLocal<boolean>(SCAN_ENABLED_KEY)]);
  if (enabled) chrome.alarms.create(AUTO_ALARM, { periodInMinutes: 2, delayInMinutes: 0.2 });
  else chrome.alarms.clear(AUTO_ALARM);
  // Scanning rides on the auto-apply opt-in: without it the scan switches itself off.
  if (!enabled && scanOn) await setLocal({ [SCAN_ENABLED_KEY]: false });
  if (enabled && scanOn) chrome.alarms.create(SCAN_ALARM, { periodInMinutes: SCAN_PERIOD_MINUTES, delayInMinutes: 5 });
  else chrome.alarms.clear(SCAN_ALARM);
}

function waitForTab(tabId: number, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error('tab_load_timeout')), timeoutMs);
    const onUpd = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') done();
    };
    const done = (err?: Error) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpd);
      err ? reject(err) : resolve();
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId).then((t: any) => t?.status === 'complete' && done()).catch(() => undefined);
  });
}

async function inject(tabId: number, run: AutoRun, mayAutoSubmit: boolean) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['easyapply.js'] });
  const info = await getLocal<AutoInfo>(AUTO_INFO_KEY);
  const eligibility = info?.eligibility ? { title: run.title, ...info.eligibility } : undefined;
  await chrome.tabs.sendMessage(tabId, { type: 'qwik:easyapply', applicationId: run.applicationId, mayAutoSubmit, eligibility });
}

/** One poll: flush an unreported result, watch a stuck run, otherwise start the next eligible LinkedIn task. */
async function pollAuto(): Promise<void> {
  if (starting) return;
  starting = true;
  try {
    const { token } = await store();
    if (!token) return;
    await flushPending();
    // One tab (default): a running scan holds the background tab. With two tabs the scan has its own.
    if ((await getLocal(SCAN_RUN_KEY)) && !(await overlapAllowed())) return;
    const run = await getLocal<AutoRun>(AUTO_RUN_KEY);
    if (run) {
      if (Date.now() - run.startedAt > RUN_TIMEOUT_MS) await finishRun(run.applicationId, { outcome: 'needs_input', reason: 'timeout', questions: [] });
      return;
    }
    const [enabled, paused, nextAt] = await Promise.all([
      getLocal<boolean>(AUTO_ENABLED_KEY),
      getLocal<boolean>(AUTO_PAUSED_KEY),
      getLocal<number>(AUTO_NEXT_KEY),
    ]);
    if (!mayStart({ enabled: !!enabled, paused: !!paused, running: false, nextAt: nextAt ?? null, now: Date.now() })) return;

    const data = (await api('/extension/tasks')) as { tasks: Task[]; auto?: AutoInfo };
    if (data.auto) {
      await setLocal({ [AUTO_INFO_KEY]: data.auto });
      await rememberTabs(data.auto.extensionTabs);
    }
    // The server's current setting wins over what was remembered: with one tab, never start beside a running scan.
    if ((await getLocal(SCAN_RUN_KEY)) && !mayOverlap(data.auto?.extensionTabs)) return;
    if (data.auto?.autoApplyConsented === false) {
      await syncAutoFromTasks(data.auto); // opt-in was withdrawn elsewhere: switch off, do not start
      return;
    }
    const task = pickNextTask(data.tasks);
    if (!task) return;
    await startRun(task);
  } catch {
    /* offline / unlinked: try again on the next alarm */
  } finally {
    starting = false;
  }
}

async function startRun(task: Task) {
  const run: AutoRun = { applicationId: task.applicationId, title: task.jobTitle, company: task.company, tabId: null, startedAt: Date.now(), submitAttempted: false, reinjects: 0 };
  await setLocal({ [AUTO_RUN_KEY]: run });
  chrome.alarms.create(AUTO_WATCHDOG, { delayInMinutes: RUN_TIMEOUT_MS / 60_000 + 0.5 });
  try {
    const tab = await openWorkTab(task.url);
    run.tabId = tab.tabId;
    run.windowId = tab.windowId;
    await setLocal({ [AUTO_RUN_KEY]: run });
    await waitForTab(tab.tabId);
    await sleepMs(2500 + Math.random() * 2000); // let the page render
    await inject(tab.tabId, run, task.autoSubmit?.allowed === true);
  } catch (err) {
    await finishRun(run.applicationId, { outcome: 'needs_input', reason: 'tab_failed', questions: [] });
  }
}

function reportBody(result: EasyApplyResult, pageUrl?: string) {
  switch (result.outcome) {
    case 'submitted':
      return { outcome: 'submitted', pageUrl };
    case 'needs_input':
      return { outcome: 'needs_input', reason: result.reason, questions: result.questions.slice(0, 50), pageUrl };
    case 'external':
      return { outcome: 'external', externalUrl: result.url ?? undefined, pageUrl };
    case 'skipped':
      return { outcome: 'skipped', reason: result.reason.slice(0, 200), pageUrl };
    case 'failed':
      return { outcome: 'failed', reason: result.reason, pageUrl };
  }
}

async function postResult(applicationId: string, body: unknown) {
  await api(`/extension/tasks/${encodeURIComponent(applicationId)}/result`, { method: 'POST', body });
}

async function flushPending() {
  const pending = (await getLocal<{ applicationId: string; body: unknown }[]>('autoPending')) ?? [];
  if (!pending.length) return;
  const rest: typeof pending = [];
  for (const p of pending) {
    try {
      await postResult(p.applicationId, p.body);
    } catch {
      rest.push(p);
    }
  }
  await setLocal({ autoPending: rest });
}

/** Ends the current run exactly once: clear state, close the tab, report to the API (queued if offline). */
async function finishRun(applicationId: string, result: EasyApplyResult, pageUrl?: string) {
  const run = await getLocal<AutoRun>(AUTO_RUN_KEY);
  if (!run || run.applicationId !== applicationId) return; // already finished
  await chrome.storage.local.remove(AUTO_RUN_KEY);
  chrome.alarms.clear(AUTO_WATCHDOG);
  await closeWorkTab(run.tabId, run.windowId);

  const body = reportBody(result, pageUrl);
  try {
    await postResult(applicationId, body);
  } catch {
    const pending = (await getLocal<unknown[]>('autoPending')) ?? [];
    await setLocal({ autoPending: [...pending, { applicationId, body }].slice(-20) });
  }

  const info = await getLocal<AutoInfo>(AUTO_INFO_KEY);
  const gap = result.outcome === 'submitted' ? gapMs(info?.minGapSeconds) : gapMs({ min: 60, max: 120 });
  const detail = result.outcome === 'needs_input' || result.outcome === 'failed' || result.outcome === 'skipped' ? result.reason : result.outcome === 'external' ? 'applies on the company site' : undefined;
  const upd: Record<string, unknown> = {
    [AUTO_LAST_KEY]: { title: run.title, outcome: result.outcome, detail, at: Date.now() },
    [AUTO_NEXT_KEY]: Date.now() + gap,
  };
  if (result.outcome === 'submitted' && info) upd[AUTO_INFO_KEY] = { ...info, appliedToday: info.appliedToday + 1, appliedTodayTotal: info.appliedTodayTotal + 1 };
  // A login wall or captcha means the account needs a human: stop the runner rather than keep poking LinkedIn.
  if (result.outcome === 'needs_input' && (result.reason === 'captcha' || result.reason === 'login_wall')) upd[AUTO_PAUSED_KEY] = true;
  await setLocal(upd);
}

// ------------------------------------------------------------------ LinkedIn scan (finds jobs to apply to)

interface ScanRun {
  runId: string;
  startedAt: number;
  searches: ScanPlanSearch[];
  /** Where this run starts in the user's full combination list, and how many combinations there are. */
  cursor: number;
  total: number;
  timeoutMs?: number;
  maxPages: number;
  totals: ScanCounts;
  manual: boolean;
  /** One entry per tab still working; a lane with nothing left to search is removed. */
  lanes: ScanLane[];
  /** How many lanes the run started with (the stall limit depends on it). */
  laneCount: number;
  /** The next search no lane has taken yet. */
  nextIndex: number;
  /** Searches fully read so far. */
  done: number;
  stalled?: number;
  /** Lane tabs that were closed before their lane finished. */
  closedTabs?: number;
}

/** The user's scan limits as the server reports them (read-only here); refreshed at most every 5 minutes. */
async function scanLimits(): Promise<ScanLimits | null> {
  const cached = await getLocal<{ at: number; limits: ScanLimits }>(SCAN_LIMITS_KEY);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.limits;
  try {
    if (!(await store()).token) return cached?.limits ?? null;
    const plan = (await api('/extension/scan-plan?peek=1')) as ScanPlan; // read-only: does not use up a rotation window
    if (plan?.limits) await setLocal({ [SCAN_LIMITS_KEY]: { at: Date.now(), limits: plan.limits } });
    if (plan) await rememberTabs(plan.extensionTabs);
    return plan?.limits ?? cached?.limits ?? null;
  } catch {
    return cached?.limits ?? null;
  }
}

async function scanStatus(): Promise<ScanStatus> {
  const [enabled, run, paused, last, nextAt, blocked, coverage] = await Promise.all([
    getLocal<boolean>(SCAN_ENABLED_KEY),
    getLocal<ScanRun>(SCAN_RUN_KEY),
    getLocal<ScanStatus['paused']>(SCAN_PAUSED_KEY),
    getLocal<ScanStatus['last']>(SCAN_LAST_KEY),
    getLocal<number>(SCAN_NEXT_KEY),
    getLocal<string>(SCAN_BLOCKED_KEY),
    getLocal<ScanStatus['coverage']>(SCAN_COVERAGE_KEY),
  ]);
  const progress: ScanStatus['progress'] = run ? buildScanProgress(run) : null;
  return {
    enabled: !!enabled, running: !!run, paused: paused ?? null, last: last ?? null, nextAt: nextAt ?? null, blocked: blocked ?? null,
    limits: await scanLimits(), progress, coverage: coverage ?? null,
  };
}

async function endScan(run: ScanRun, note?: { message?: string; pause?: { reason: string; message: string } }) {
  await chrome.storage.local.remove(SCAN_RUN_KEY);
  chrome.alarms.clear(SCAN_WATCHDOG);
  chrome.alarms.clear(SCAN_SEARCH_WATCHDOG);
  await Promise.all(run.lanes.filter((l) => l.tabId != null).map((l) => closeWorkTab(l.tabId, l.windowId)));
  const upd: Record<string, unknown> = {
    [SCAN_LAST_KEY]: { at: Date.now(), found: run.totals.received, created: run.totals.created, ...(note?.message ? { message: note.message } : {}) },
    [SCAN_NEXT_KEY]: Date.now() + nextScanDelayMinutes((await getLocal<{ limits: ScanLimits }>(SCAN_LIMITS_KEY))?.limits?.minGapMinutes) * 60_000,
  };
  // One tab: the Easy Apply runner waits a minute or two before it opens its own tab. Two tabs: it never waited for the scan.
  if (!(await overlapAllowed())) upd[AUTO_NEXT_KEY] = Date.now() + gapMs({ min: 60, max: 120 });
  if (note?.pause) upd[SCAN_PAUSED_KEY] = { ...note.pause, at: Date.now() };
  // Searches fully read before the scan ended (a search that was stopped or stalled does not count).
  if (run.total > 0) upd[SCAN_COVERAGE_KEY] = { covered: coveredAfter(run.cursor, run.total, run.done), total: run.total, at: Date.now() };
  await setLocal(upd);
}

/**
 * Every change to the persisted scan run goes through this one in-memory queue: lanes finish at overlapping times and
 * each change is read-modify-write, so without it one lane's update could overwrite another's. Never hold it across a
 * long wait (the pause between searches, a page load): sleep outside, then re-read the run inside.
 */
let scanLock: Promise<unknown> = Promise.resolve();
function withScanLock<T>(fn: () => Promise<T>): Promise<T> {
  const p = scanLock.then(fn);
  scanLock = p.catch(() => undefined);
  return p;
}

const saveRun = (run: ScanRun) => setLocal({ [SCAN_RUN_KEY]: run });

/** Runs `fn` on the current run under the lock, or returns undefined when that run has ended (or another one started). */
function mutateRun<T>(runId: string, fn: (run: ScanRun) => Promise<T>): Promise<T | undefined> {
  return withScanLock(async () => {
    const run = await getLocal<ScanRun>(SCAN_RUN_KEY);
    if (!run || run.runId !== runId) return undefined;
    return fn(run);
  });
}

/**
 * Starts one scan: several background tabs ("lanes"), each working through the plan's searches one after another,
 * never in parallel with an Easy Apply run (unless two tabs are allowed). Local rules only decide whether to try; the
 * server's scan plan decides whether scanning is allowed now (consent, pause, active hours, minimum gap, daily cap),
 * what to search for and how many tabs. Never retries on its own after a failure.
 */
async function startScan(manual: boolean): Promise<{ started: boolean; reason?: string }> {
  if (starting) return { started: false, reason: 'busy' };
  starting = true;
  try {
    const { token } = await store();
    if (!token) return { started: false, reason: 'not linked' };
    const [enabled, paused, scanning, applying, autoOn] = await Promise.all([
      getLocal<boolean>(SCAN_ENABLED_KEY),
      getLocal<unknown>(SCAN_PAUSED_KEY),
      getLocal<unknown>(SCAN_RUN_KEY),
      getLocal<unknown>(AUTO_RUN_KEY),
      getLocal<boolean>(AUTO_ENABLED_KEY),
    ]);
    if (!autoOn) return { started: false, reason: 'Turn on auto-apply first' };
    if (manual && !enabled) return { started: false, reason: 'Turn on "Scan LinkedIn for jobs automatically" first' };
    if (!mayScan({ enabled: !!enabled, paused: !!paused, scanning: !!scanning, applying: !!applying, manual, tabs: await getLocal<number>(EXT_TABS_KEY) })) return { started: false, reason: 'busy' };

    const plan = (await api('/extension/scan-plan')) as ScanPlan;
    await rememberTabs(plan.extensionTabs);
    if (plan.limits) await setLocal({ [SCAN_LIMITS_KEY]: { at: Date.now(), limits: plan.limits } });
    // The server's current setting wins: with one tab a scan never starts beside a running application.
    if (applying && !mayOverlap(plan.extensionTabs)) return { started: false, reason: 'busy' };
    if (!plan.allowed) {
      const next = plan.nextAllowedAt ? Date.parse(plan.nextAllowedAt) : null;
      await setLocal({ [SCAN_BLOCKED_KEY]: plan.reason, ...(next ? { [SCAN_NEXT_KEY]: next } : {}) });
      return { started: false, reason: plan.reason };
    }
    await chrome.storage.local.remove([SCAN_BLOCKED_KEY, SCAN_PAUSED_KEY]);
    const searches = usableSearches(plan.searches);
    if (!searches.length) return { started: false, reason: 'No searches yet. Add job titles in QwikApply settings.' };

    const laneCount = scanLaneCount(plan.scanParallel, searches.length);
    const run: ScanRun = {
      runId: crypto.randomUUID(),
      startedAt: Date.now(),
      searches,
      cursor: plan.cursor ?? 0,
      total: plan.totalCombinations ?? searches.length,
      timeoutMs: scanTimeoutMs(Math.ceil(searches.length / laneCount), Math.min(Math.max(plan.limits.maxPagesPerSearch, 1), 5)),
      maxPages: Math.min(Math.max(plan.limits.maxPagesPerSearch, 1), 5),
      totals: { received: 0, created: 0, duplicates: 0, skipped: 0 },
      manual,
      laneCount,
      lanes: Array.from({ length: laneCount }, (_, k) => ({ id: k, tabId: null, index: k })),
      nextIndex: laneCount,
      done: 0,
    };
    await withScanLock(() => saveRun(run));
    chrome.alarms.create(SCAN_WATCHDOG, { delayInMinutes: (run.timeoutMs ?? SCAN_TIMEOUT_MS) / 60_000 });
    chrome.alarms.create(SCAN_SEARCH_WATCHDOG, { delayInMinutes: 1, periodInMinutes: 1 });
    // Lanes open their tabs a few seconds apart, so the tabs do not all load LinkedIn in the same instant.
    laneStartDelaysMs(laneCount).forEach((delay, k) => void launchLane(run.runId, k, delay));
    return { started: true };
  } catch (err) {
    return { started: false, reason: (err as Error).message };
  } finally {
    starting = false;
  }
}

/** Ends the scan because opening or driving a lane's tab failed. */
async function failScan(runId: string, laneId: number, fallbackStep: string, err: unknown) {
  await mutateRun(runId, (run) => {
    const step = run.lanes.find((l) => l.id === laneId)?.step ?? fallbackStep;
    return endScan(run, { message: `could not open LinkedIn (${step}: ${(err as Error)?.message?.slice(0, 80) ?? 'error'})` });
  });
}

/** Opens a lane's tab on its first search after `delayMs`, then starts reading. */
async function launchLane(runId: string, laneId: number, delayMs: number) {
  try {
    if (delayMs) await sleepMs(delayMs);
    const opened = await mutateRun(runId, async (run) => {
      const lane = run.lanes.find((l) => l.id === laneId);
      if (!lane) return false;
      const tab = await openWorkTab(run.searches[lane.index].url);
      lane.tabId = tab.tabId;
      lane.windowId = tab.windowId;
      lane.searchStartedAt = Date.now();
      await saveRun(run);
      return true;
    });
    if (opened) await openSearch(runId, laneId);
  } catch (err) {
    await failScan(runId, laneId, 'start', err);
  }
}

/** Records where a lane is, so a stall can say what it was waiting for. False when the run or lane is gone. */
async function laneStep(runId: string, laneId: number, step: string, restartClock = false): Promise<boolean> {
  return !!(await mutateRun(runId, async (run) => {
    const lane = run.lanes.find((l) => l.id === laneId);
    if (!lane) return false;
    lane.step = step;
    if (restartClock) lane.searchStartedAt = Date.now();
    await saveRun(run);
    return true;
  }));
}

/** Waits for the lane's tab to load, makes sure it did not land on a login page, then starts the reader in it. */
async function openSearch(runId: string, laneId: number) {
  const info = await mutateRun(runId, async (run) => {
    const lane = run.lanes.find((l) => l.id === laneId);
    if (!lane || lane.tabId == null) return null;
    lane.searchStartedAt = Date.now();
    lane.step = 'waiting for the LinkedIn page to load';
    await saveRun(run);
    return { tabId: lane.tabId };
  });
  if (!info) return;
  await waitForTab(info.tabId);
  await sleepMs(2500 + Math.random() * 2000); // let the list render
  const tab = await chrome.tabs.get(info.tabId);
  if (/\/(login|authwall|uas\/login|checkpoint)(\/|\?|$)/i.test(String(tab?.url ?? ''))) {
    await mutateRun(runId, (run) => endScan(run, { message: 'LinkedIn asked for a sign-in', pause: { reason: 'login_wall', message: BLOCK_MESSAGES.login_wall } }));
    return;
  }
  if (!(await laneStep(runId, laneId, 'starting the page reader'))) return;
  await chrome.scripting.executeScript({ target: { tabId: info.tabId }, files: ['scan.js'] });
  if (!(await laneStep(runId, laneId, 'reading the job list (no answer from the page yet)'))) return;
  // One results page per injection: the background pages by URL. The search URL filters on Easy Apply (f_AL=true).
  const easyApplyFilter = (() => {
    try {
      return new URL(String(tab?.url ?? '')).searchParams.get('f_AL') === 'true';
    } catch {
      return false;
    }
  })();
  await chrome.tabs.sendMessage(info.tabId, { type: 'qwik:scan', maxPages: 1, easyApplyFilter });
}

/** After a pause, points the lane's tab at its current search (or its broader fallback page) and reads it. */
async function continueLane(runId: string, laneId: number, delayMs: number = betweenSearchesMs()) {
  try {
    await sleepMs(delayMs);
    const ok = await mutateRun(runId, async (run) => {
      const lane = run.lanes.find((l) => l.id === laneId);
      if (!lane || lane.tabId == null) return false; // ended meanwhile (tab closed / timeout)
      const s = run.searches[lane.index];
      const base = (lane.relaxed ? s.relaxedUrl : s.url) as string;
      await chrome.tabs.update(lane.tabId, { url: nextPageUrl(base, lane.page ?? 0) });
      lane.searchStartedAt = Date.now();
      await saveRun(run);
      return true;
    });
    if (ok) await openSearch(runId, laneId);
  } catch (err) {
    await failScan(runId, laneId, 'next search', err);
  }
}

/**
 * Gives a lane its next search, or retires it when none are left (and ends the scan when it was the last working
 * lane). Call under the lock; the caller runs `continueLane` outside it when this returns 'continue'.
 */
async function advanceLane(run: ScanRun, lane: ScanLane, counted: boolean): Promise<'continue' | 'closed' | 'ended'> {
  if (counted) run.done++;
  lane.relaxed = false;
  lane.page = 0;
  lane.seen = undefined;
  lane.searchStartedAt = undefined;
  lane.step = undefined;
  const next = nextUnassigned(run.nextIndex, run.searches.length);
  if (next !== null) {
    lane.index = next;
    run.nextIndex = next + 1;
    await saveRun(run);
    return 'continue';
  }
  // Nothing left for this lane: take it out of the run first, so closing its tab is not mistaken for the user closing it.
  run.lanes = run.lanes.filter((l) => l.id !== lane.id);
  const finished = scanFinished(run.nextIndex, run.searches.length, run.lanes.length);
  if (finished) {
    const notes = [
      run.stalled ? `${run.stalled} search${run.stalled > 1 ? 'es' : ''} got no answer from the page` : '',
      run.closedTabs ? `${run.closedTabs} tab${run.closedTabs > 1 ? 's' : ''} closed early` : '',
    ].filter(Boolean);
    await endScan(run, notes.length ? { message: notes.join('; ') } : undefined);
  }
  else await saveRun(run);
  await closeWorkTab(lane.tabId, lane.windowId);
  return finished ? 'ended' : 'closed';
}

/** Pause before the next results page of the same search (shorter than between two searches). */
const betweenPagesMs = () => Math.round(3_000 + Math.random() * 3_000);

/** One lane's reader finished one results page: send its cards, then read the next page, the next search, or end the scan. */
async function onScanDone(result: ScanPageResult, sender: any) {
  const tabId = sender?.tab?.id;
  if (tabId == null) return;
  const first = await withScanLock(async () => {
    const run = await getLocal<ScanRun>(SCAN_RUN_KEY);
    const lane = run?.lanes.find((l) => l.tabId === tabId);
    if (!run || !lane) return null;
    const search = run.searches[lane.index];
    const page = lane.page ?? 0;
    // The relaxed fallback applies to the first page only.
    const retry = page === 0 && !!search && shouldRetryRelaxed(search, result, !!lane.relaxed);
    if (retry) {
      // The filtered page had no results: read the broader page once, as part of the same search.
      lane.relaxed = true;
      lane.searchStartedAt = undefined;
      await saveRun(run);
    }
    return { relaxed: retry, runId: run.runId, laneId: lane.id, index: lane.index, searchId: search?.id, page, seen: lane.seen ?? [], maxPages: run.maxPages, wasRelaxed: !!lane.relaxed };
  });
  if (!first) return;
  const { runId, laneId, index } = first;

  // Post this page's cards right away. An empty page is posted too, so the diagnostics of empty searches reach the server.
  // Cards that are all repeats of earlier pages are not posted again.
  const fresh = countNewIds(result.cards, first.seen);
  let counts: ScanCounts | null = null;
  try {
    const jobs = result.cards.slice(0, MAX_CARDS_PER_POST);
    const repeat = first.page > 0 && jobs.length > 0 && fresh === 0;
    if (first.searchId && !repeat) {
      counts = (await api('/extension/scan-results', { method: 'POST', body: { runId, searchId: first.searchId, jobs, ...(result.diag ? { diag: result.diag } : {}) } })) as ScanCounts;
    }
  } catch (err) {
    await mutateRun(runId, (run) => endScan(run, { message: (err as Error).message.slice(0, 120) }));
    return;
  }
  if (first.relaxed) {
    if (counts) await mutateRun(runId, async (run) => { run.totals = sumCounts(run.totals, counts as ScanCounts); await saveRun(run); });
    return continueLane(runId, laneId);
  }
  const outcome = await mutateRun(runId, async (run) => {
    if (counts) run.totals = sumCounts(run.totals, counts);
    if (result.status === 'blocked') {
      await endScan(run, { message: 'stopped', pause: { reason: result.reason, message: BLOCK_MESSAGES[result.reason] } });
      return 'ended' as const;
    }
    const lane = run.lanes.find((l) => l.id === laneId && l.index === index);
    if (!lane) { await saveRun(run); return 'ended' as const; } // skipped by the watchdog meanwhile
    if (result.status === 'timeout') {
      // This search's page never showed a job list: skip it and try the next one rather than giving up on the scan.
      run.stalled = (run.stalled ?? 0) + 1;
      if (run.stalled >= stallLimit(run.laneCount)) {
        await endScan(run, { message: 'the job list did not load' });
        return 'ended' as const;
      }
    }
    if (shouldContinuePaging({ status: result.status, cards: result.cards, seen: first.seen, page: first.page, maxPages: run.maxPages, relaxed: first.wasRelaxed })) {
      lane.seen = [...new Set([...first.seen, ...result.cards.map((c) => c.externalId)])];
      lane.page = first.page + 1;
      lane.searchStartedAt = undefined;
      await saveRun(run);
      return 'page' as const;
    }
    return advanceLane(run, lane, result.status !== 'timeout');
  });
  if (outcome === 'page') await continueLane(runId, laneId, betweenPagesMs());
  else if (outcome === 'continue') await continueLane(runId, laneId);
}

/** Searches that got no answer from the page reader for too long are skipped, instead of waiting for the whole-scan limit. */
async function scanSearchWatchdog() {
  const resume: { runId: string; laneId: number }[] = [];
  await withScanLock(async () => {
    const run = await getLocal<ScanRun>(SCAN_RUN_KEY);
    if (!run) return;
    for (const lane of [...run.lanes]) {
      if (!isSearchStalled(lane.searchStartedAt, Date.now())) continue;
      run.stalled = (run.stalled ?? 0) + 1;
      if (run.stalled >= stallLimit(run.laneCount)) {
        await endScan(run, { message: `timed out while ${lane.step ?? 'scanning'}` });
        return;
      }
      const r = await advanceLane(run, lane, false);
      if (r === 'ended') return;
      if (r === 'continue') resume.push({ runId: run.runId, laneId: lane.id });
    }
  });
  for (const r of resume) void continueLane(r.runId, r.laneId);
}

async function scanWatchdog() {
  await withScanLock(async () => {
    const run = await getLocal<ScanRun>(SCAN_RUN_KEY);
    if (run && Date.now() - run.startedAt > (run.timeoutMs ?? SCAN_TIMEOUT_MS)) await endScan(run, { message: `timed out while ${run.lanes[0]?.step ?? 'scanning'}` });
  });
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function fetchResume(applicationId: string): Promise<ResumeFile | null> {
  const res = await apiRaw(`/extension/tasks/${encodeURIComponent(applicationId)}/resume`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Resume request failed (${res.status})`);
  const disp = res.headers.get('content-disposition') ?? '';
  const name = /filename="?([^";]+)"?/i.exec(disp)?.[1] ?? 'Resume.pdf';
  const buf = await res.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 8 * 1024 * 1024) return null;
  return { name, type: res.headers.get('content-type')?.split(';')[0] || 'application/pdf', base64: toBase64(buf) };
}

/** Messages from the Easy Apply script are accepted only from the tab of the current run. */
async function assertRunTab(applicationId: string, sender: any): Promise<AutoRun> {
  const run = await getLocal<AutoRun>(AUTO_RUN_KEY);
  if (!run || run.applicationId !== applicationId || sender?.tab?.id !== run.tabId) throw new Error('Not the active automatic run');
  return run;
}

chrome.alarms?.onAlarm.addListener((a: { name: string }) => {
  if (a.name === AUTO_ALARM) void pollAuto();
  if (a.name === AUTO_WATCHDOG) void pollAuto(); // pollAuto ends a run that outlived RUN_TIMEOUT_MS
  if (a.name === SCAN_ALARM) void startScan(false);
  if (a.name === SCAN_WATCHDOG) void scanWatchdog();
  if (a.name === SCAN_SEARCH_WATCHDOG) void scanSearchWatchdog();
});
chrome.runtime.onInstalled?.addListener(() => void ensureAlarm());
chrome.runtime.onStartup?.addListener(() => {
  void ensureAlarm();
  void syncAutoFromServer();
});
chrome.tabs.onRemoved?.addListener(async (tabId: number) => {
  const run = await getLocal<AutoRun>(AUTO_RUN_KEY);
  if (run && run.tabId === tabId) await finishRun(run.applicationId, { outcome: 'needs_input', reason: 'tab_closed', questions: [] });
  // One scan tab closed (by the user or by Chrome): that tab stops, the other tabs carry on. The scan ends when none are left.
  await withScanLock(async () => {
    const scan = await getLocal<ScanRun>(SCAN_RUN_KEY);
    const lane = scan?.lanes.find((l) => l.tabId === tabId);
    if (!scan || !lane) return;
    scan.lanes = scan.lanes.filter((l) => l.id !== lane.id);
    scan.closedTabs = (scan.closedTabs ?? 0) + 1;
    if (!scan.lanes.length) await endScan(scan, { message: scan.closedTabs > 1 ? `${scan.closedTabs} tabs closed` : 'tab closed' });
    else await saveRun(scan);
  });
});
// Chrome can swap a tab for a new one (prerendering, discarding): follow the scan lane to its new tab id.
chrome.tabs.onReplaced?.addListener(async (addedTabId: number, removedTabId: number) => {
  await withScanLock(async () => {
    const scan = await getLocal<ScanRun>(SCAN_RUN_KEY);
    const lane = scan?.lanes.find((l) => l.tabId === removedTabId);
    if (!scan || !lane) return;
    lane.tabId = addedTabId;
    await saveRun(scan);
  });
});
// A full-page navigation inside the run (e.g. the apply flow opens its own page) drops the injected script: re-inject once.
chrome.tabs.onUpdated?.addListener(async (tabId: number, info: { status?: string }) => {
  if (info.status !== 'complete') return;
  const run = await getLocal<AutoRun>(AUTO_RUN_KEY);
  if (!run || run.tabId !== tabId || run.reinjects >= 1 || Date.now() - run.startedAt < 15_000) return;
  run.reinjects++;
  await setLocal({ [AUTO_RUN_KEY]: run });
  await inject(tabId, run, true).catch(() => undefined);
});

async function handle(req: BgRequest, sender?: any): Promise<unknown> {
  switch (req.type) {
    case 'state': {
      const { token, apiBase } = await store();
      return { linked: !!token, apiBase };
    }
    case 'link': {
      const r = await api('/extension/devices', { method: 'POST', auth: false, body: buildLinkBody(req.code, req.consent) });
      await chrome.storage.local.set({ [TOKEN_KEY]: r.deviceToken });
      return { linked: true };
    }
    case 'unlink':
      await chrome.storage.local.remove([TOKEN_KEY, 'activeTask', AUTO_RUN_KEY, AUTO_ENABLED_KEY, SCAN_RUN_KEY, SCAN_ENABLED_KEY, SCAN_PAUSED_KEY, SCAN_BLOCKED_KEY, SCAN_LIMITS_KEY, SCAN_COVERAGE_KEY, EXT_TABS_KEY]);
      chrome.alarms.clear(SCAN_ALARM);
      return { linked: false };
    case 'scanStatus':
      return scanStatus();
    case 'scanSet': {
      if (req.enabled && !(await getLocal<boolean>(AUTO_ENABLED_KEY))) throw new Error('Turn on auto-apply first. Scanning needs that opt-in.');
      await setLocal({ [SCAN_ENABLED_KEY]: req.enabled });
      if (req.enabled) await chrome.storage.local.remove([SCAN_PAUSED_KEY, SCAN_BLOCKED_KEY]);
      await ensureAlarm();
      return scanStatus();
    }
    case 'scanNow': {
      const r = await startScan(true);
      if (!r.started) throw new Error(r.reason === 'busy' ? 'Another task is running in the background tab. Try again in a few minutes.' : r.reason || 'Could not start a scan');
      return scanStatus();
    }
    case 'scanDone':
      await onScanDone(req.result, sender);
      return { ok: true };
    case 'setApiBase':
      await chrome.storage.local.set({ [BASE_KEY]: req.apiBase.trim() || DEFAULT_API_BASE });
      return { ok: true };
    case 'tasks': {
      const data = await api('/extension/tasks');
      if (data?.auto) {
        await setLocal({ [AUTO_INFO_KEY]: data.auto });
        await rememberTabs(data.auto.extensionTabs);
        await syncAutoFromTasks(data.auto);
      }
      return data;
    }
    case 'autoStatus':
      return autoStatus();
    case 'autoSet': {
      if (req.enabled !== undefined) await setLocal({ [AUTO_ENABLED_KEY]: req.enabled, ...(req.enabled ? { [AUTO_PAUSED_KEY]: false } : {}) });
      if (req.paused !== undefined) await setLocal({ [AUTO_PAUSED_KEY]: req.paused });
      await ensureAlarm();
      if (req.enabled || req.paused === false) void pollAuto();
      return autoStatus();
    }
    case 'autoConsent': {
      // Server first: only enable locally once it confirmed the opt-in.
      const confirmed = await setServerAutoConsent(
        (enabled) => api('/extension/auto-apply', { method: 'POST', body: { enabled } }),
        req.enabled,
      );
      await setLocal({ [AUTO_ENABLED_KEY]: confirmed, ...(confirmed ? { [AUTO_PAUSED_KEY]: false } : {}) });
      await ensureAlarm();
      if (confirmed) void pollAuto();
      return autoStatus();
    }
    case 'resumeFile':
      await assertRunTab(req.applicationId, sender);
      return fetchResume(req.applicationId);
    case 'beforeSubmit': {
      const run = await assertRunTab(req.applicationId, sender);
      // The server refuses (409/403) when the policy forbids it or a submit was already recorded: then we do NOT click.
      await api(`/extension/tasks/${encodeURIComponent(req.applicationId)}/submit-attempt`, { method: 'POST' });
      run.submitAttempted = true;
      await setLocal({ [AUTO_RUN_KEY]: run });
      return { ok: true };
    }
    case 'autoDone':
      await assertRunTab(req.applicationId, sender);
      await finishRun(req.applicationId, req.result, req.pageUrl);
      return { ok: true };
    case 'answers':
      return api('/extension/answers', { method: 'POST', body: { url: req.url, fields: req.fields } });
    case 'saveJob':
      return api('/extension/save-job', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
    case 'result':
      return api(`/extension/tasks/${encodeURIComponent(req.applicationId)}/result`, {
        method: 'POST',
        body: { outcome: req.outcome, pageUrl: req.pageUrl },
      });
  }
}

chrome.runtime.onMessage.addListener((msg: BgRequest, sender: unknown, sendResponse: (r: BgResponse) => void) => {
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data }),
    (err: Error) => sendResponse({ ok: false, error: err.message }),
  );
  return true;
});
