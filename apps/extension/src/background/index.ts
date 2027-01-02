import { BgRequest, BgResponse, DEFAULT_API_BASE, EasyApplyStatus, GovQueue, GovQueueJob, GovRunState, LinkedInJobFacts, LinkedInQueue, NextJobRules, PageOutcome, ProfileRunState, ReachRunState, ReachTask, ResumeFile, RunJob, Task } from '../shared/types';
import { isOfficialPage } from '../shared/official';
import { MAX_WAIT_MS } from '../shared/wait';
import { buildLinkBody } from '../shared/link';
import { AUTO_FILL_KEY, taskFor } from '../shared/auto-fill';
import { PROFILE_STEPS, profileUrl } from '../content/own-profile';
import { LINKEDIN_ORIGINS, isLinkedIn, linkedInJobUrl } from '../shared/linkedin';
import { GOING_KEY, Going, OPENED_KEY, arrival, withOpened } from '../shared/linkedin-queue';
import { AccountRequest, CodeReply, VaultRequest, isAccountRequest, isVaultRequest } from '../vault/messages';
import { Sender, ServerCheck, createAccountService } from '../vault/service';
import { Vault } from '../vault/vault';
import { Pending, afterLoad } from './after-submit';
import { createCheckRound } from './check-round';
import { LIST_KEY, MAX_PASSED, PICK_KEY, PROFILE_REST_KEY, REACH_REST_KEY, REST_KEY, RETRIED_KEY, RUN_KEY, TRY_EVERY_MIN, listToOpen, nextStep, restUntil, restsAfter, type AutoRun, type RunEnd } from './auto-run';
import { keepAlarm } from './alarms';
import { mayRepeat, reach } from './reach';
import { SITES, SiteRequest, isSiteRequest } from '../shared/sites';
import { createSiteRunner } from './site-run';

const TOKEN_KEY = 'deviceToken';
const BASE_KEY = 'apiBase';
const GOV_RUN_KEY = 'govRun';
type StoredGovRun = { tabId: number; job: GovQueueJob; queue: GovQueueJob[]; skippedIds: string[] };
const getGovRun = async (): Promise<StoredGovRun | null> => {
  const run = ((await chrome.storage.session.get(GOV_RUN_KEY))[GOV_RUN_KEY] as StoredGovRun | undefined) ?? null;
  if (!run) return null;
  if (typeof chrome.tabs.get === 'function') {
    const exists = await chrome.tabs.get(run.tabId).then(() => true, () => false);
    if (!exists) {
      await chrome.storage.session.remove(GOV_RUN_KEY);
      return null;
    }
  }
  return run;
};
const setGovRun = (run: StoredGovRun) => chrome.storage.session.set({ [GOV_RUN_KEY]: run });
const clearGovRun = () => chrome.storage.session.remove(GOV_RUN_KEY);

async function govInject(tabId: number, job: GovQueueJob, url: string) {
  if (!isOfficialPage(url)) return;
  const origin = `${new URL(url).origin}/*`;
  if (!(await chrome.permissions.contains({ origins: [origin] }))) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: ['govform.js'] });
  await chrome.tabs.sendMessage(tabId, { type: 'qwik:gov', auto: true, job });
}

async function store() {
  const s = await chrome.storage.local.get([TOKEN_KEY, BASE_KEY]);
  return { token: (s[TOKEN_KEY] as string | undefined) ?? null, apiBase: ((s[BASE_KEY] as string | undefined) ?? DEFAULT_API_BASE).replace(/\/+$/, '') };
}

async function clearAccountState() {
  const session = await chrome.storage.session.get(null);
  const sessionKeys = Object.keys(session).filter(
    (k) =>
      k === RUN_KEY ||
      k === 'checkRound' ||
      k === REST_KEY ||
      k === REACH_REST_KEY ||
      k === PROFILE_REST_KEY ||
      k === RETRIED_KEY ||
      k === OPENED_KEY ||
      k === GOING_KEY ||
      k === GOV_RUN_KEY ||
      k === CONNECTING_KEY ||
      k === GOV_STARTING_KEY ||
      k === 'siteRun' ||
      k === 'siteCursor' ||
      k.startsWith('pending:') ||
      k.startsWith('started:') ||
      k.startsWith('siteRest:') ||
      k.startsWith('siteState:'),
  );
  if (sessionKeys.length) await chrome.storage.session.remove(sessionKeys);
  const local = await chrome.storage.local.get(null);
  const localKeys = Object.keys(local).filter((k) => k === LINKEDIN_KEY || k.startsWith('siteSeen:'));
  if (localKeys.length) await chrome.storage.local.remove(localKeys);
}

async function apiRaw(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<Response> {
  const { token, apiBase } = await store();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.auth !== false) {
    if (!token) throw new Error('Not linked');
    headers.Authorization = `Device ${token}`;
  }
  const method = init.method ?? 'GET';
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const res = await reach(() => fetch(`${apiBase}${path}`, { method, headers, body }), mayRepeat(method, path));
  if (res.status === 401 && init.auth !== false) {
    await chrome.storage.local.remove(TOKEN_KEY); // revoked from the web app
    await clearAccountState();
    throw new Error('This browser was unlinked. Link it again from QwikApply.');
  }
  return res;
}

async function api(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) {
  const res = await apiRaw(path, init);
  const text = await res.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const m = json?.message;
    throw new Error(Array.isArray(m) ? m.join(', ') : m || `Request failed (${res.status})`);
  }
  return json;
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

async function fetchGovFile(id: string, pageUrl: string): Promise<ResumeFile> {
  const res = await apiRaw(`/extension/gov/files/${encodeURIComponent(id)}?url=${encodeURIComponent(pageUrl)}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `The file could not be loaded (${res.status})`);
  return { name: 'file', type: res.headers.get('content-type')?.split(';')[0] || 'application/pdf', base64: toBase64(await res.arrayBuffer()) };
}

const pendingKey = (tabId: number) => `pending:${tabId}`;
async function pendingFor(tabId: number): Promise<Pending | undefined> {
  return (await chrome.storage.session.get(pendingKey(tabId)))[pendingKey(tabId)];
}
const setPending = (tabId: number, p: Pending) => chrome.storage.session.set({ [pendingKey(tabId)]: p });
const clearPending = (tabId: number) => chrome.storage.session.remove(pendingKey(tabId));

const reportPage = (applicationId: string, outcome: PageOutcome, pageUrl?: string) =>
  api(`/extension/page/${encodeURIComponent(applicationId)}/result`, { method: 'POST', body: { outcome, pageUrl } });

const checks = createCheckRound({
  memory: chrome.storage.session,
  tasks: async () => (await api('/extension/tasks')).tasks as Task[],
  openTab: async (url) => (await chrome.tabs.create({ url })).id,
  goTo: (tabId, url) => chrome.tabs.update(tabId, { url }),
  fill: async (tabId, round) => {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'qwik:fill', round }, { frameId: 0 });
  },
  say: (tabId, text) => chrome.tabs.sendMessage(tabId, { type: 'qwik:notice', text }, { frameId: 0 }).catch(() => undefined),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});
chrome.tabs.onRemoved.addListener((tabId: number) => void checks.stop(tabId).catch(() => undefined));

// Content scripts must never read the open vault key, even if Chrome changes its default.
void chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
const vault = new Vault(chrome.storage.local, chrome.storage.session);
const accounts = createAccountService({
  vault,
  memory: chrome.storage.session,
  check: (origin) => api('/extension/site-accounts/check', { method: 'POST', body: { url: origin } }) as Promise<ServerCheck>,
  code: (origin, since) => api('/extension/site-accounts/code', { method: 'POST', body: { url: origin, since } }) as Promise<CodeReply>,
  log: (origin, event) => api('/extension/site-accounts/event', { method: 'POST', body: { url: origin, event } }),
  openVaultPage: () => chrome.tabs.create({ url: chrome.runtime.getURL('vault.html') }),
  extensionUrl: chrome.runtime.getURL(''),
});
keepAlarm(chrome.alarms, 'lockVault', 5);
chrome.alarms.onAlarm.addListener((a: { name: string }) => {
  if (a.name === 'lockVault') void vault.lockIfIdle();
  if (a.name === 'linkedInAuto') void autoStart().catch(() => undefined);
  if (a.name === 'siteAuto') void sites.tick().catch(() => undefined);
});

/** Signing in or signing up took the tab to a new page: look at that page, on the same site only. */
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }) => {
  if (change.status !== 'complete') return;
  void (async () => {
    if (!(await accounts.underWay(tabId))) return;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'qwik:account' }, { frameId: 0 });
  })().catch(() => undefined); // the tab went to a site we have no access to
});
chrome.tabs.onRemoved.addListener((tabId: number) => void accounts.forget(tabId));

const sites = createSiteRunner(api, async () => !!(await store()).token);
keepAlarm(chrome.alarms, 'siteAuto', TRY_EVERY_MIN);
chrome.tabs.onRemoved.addListener((tabId: number) => void sites.closed(tabId).catch(() => undefined));
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }, tab: { url?: string }) => {
  if (change.status === 'complete') void sites.loaded(tabId, tab.url).catch(() => undefined);
});

chrome.permissions.onAdded.addListener(() => {
  void (async () => {
    for (const { origins } of Object.values(SITES)) for (const tab of await chrome.tabs.query({ url: origins, discarded: false })) await sites.loaded(tab.id, tab.url);
  })().catch(() => undefined);
});

const LINKEDIN_KEY = 'linkedInSeen';
const CONNECTING_KEY = 'linkedInConnecting';
const GOV_STARTING_KEY = 'govStarting';
const RECHECK_MS = 60 * 60_000;

function normalizeApiBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_API_BASE;
  const u = new URL(trimmed);
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    throw new Error('API URL must use https:// (except localhost).');
  }
  return trimmed;
}
/** Tells the app when it changes, and otherwise once an hour. Kept across restarts, and cleared when this browser is linked anew. */
async function reportLinkedIn(state: 'connected' | 'signed_in' | 'signed_out' | 'off') {
  const seen = (await chrome.storage.local.get(LINKEDIN_KEY))[LINKEDIN_KEY] as { state: string; at: number } | undefined;
  if (seen?.state === state && Date.now() - seen.at < RECHECK_MS) return { ok: true };
  await api('/extension/linkedin', { method: 'PUT', body: { state } });
  await chrome.storage.local.set({ [LINKEDIN_KEY]: { state, at: Date.now() } });
  return { ok: true };
}

/** Chrome lets us on LinkedIn, but the app has not heard of it: look at a LinkedIn page that is open, or just say so. */
async function syncLinkedIn() {
  if (!(await store()).token || !(await chrome.permissions.contains({ origins: LINKEDIN_ORIGINS }))) return { ok: true };
  const seen = (await chrome.storage.local.get(LINKEDIN_KEY))[LINKEDIN_KEY] as { state: string } | undefined;
  if (seen && seen.state !== 'off' && seen.state !== 'connected') return { ok: true };
  if (seen?.state !== 'connected') await reportLinkedIn('connected');
  // Any page that is open tells us. One that Chrome put to sleep, or that failed to load, cannot be looked at.
  for (const tab of await chrome.tabs.query({ url: LINKEDIN_ORIGINS, discarded: false })) {
    const looked = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['linkedin.js'] }).then(() => true, () => false);
    if (looked) break;
  }
  return { ok: true };
}
chrome.runtime.onInstalled.addListener(() => void syncLinkedIn().catch(() => undefined));
/** Chrome's question closes the popup, so what follows the user's yes happens here. */
const GOV_STARTING_TTL_MS = 2 * 60_000;
function matchesAnyOrigin(added: string[] | undefined, required: string[]): boolean {
  if (!added?.length) return false;
  return added.some((a) => required.some((r) => a === r || a === '<all_urls>' || a.startsWith(r.replace(/\*$/, ''))));
}
chrome.permissions.onAdded.addListener((added?: { origins?: string[] }) => {
  void (async () => {
    const origins = added?.origins;
    const govStart = (await chrome.storage.session.get(GOV_STARTING_KEY))[GOV_STARTING_KEY] as boolean | { at: number } | undefined;
    if (govStart) {
      const fresh = govStart === true || Date.now() - govStart.at < GOV_STARTING_TTL_MS;
      if (!fresh) {
        await chrome.storage.session.remove(GOV_STARTING_KEY);
      } else if (!origins || origins.some((o) => /^https:\/\/[^/]+\//.test(o))) {
        await chrome.storage.session.remove(GOV_STARTING_KEY);
        await startGovRun().catch(() => undefined);
      }
    }
    if (!matchesAnyOrigin(origins, LINKEDIN_ORIGINS)) return;
    if (!(await chrome.storage.session.get(CONNECTING_KEY))[CONNECTING_KEY] || !(await chrome.permissions.contains({ origins: LINKEDIN_ORIGINS }))) return;
    await chrome.storage.session.remove(CONNECTING_KEY);
    await chrome.tabs.create({ url: 'https://www.linkedin.com/jobs/' });
    await syncLinkedIn();
  })().catch(() => undefined);
});

const opened = async () => ((await chrome.storage.session.get(OPENED_KEY))[OPENED_KEY] as string[] | undefined) ?? [];
const markOpened = async (url: string) => chrome.storage.session.set({ [OPENED_KEY]: withOpened(await opened(), url) });

const setGoing = (tabId: number, url: string | null) => chrome.storage.session.set({ [GOING_KEY]: { tabId, url, at: Date.now() } satisfies Going });

/** Without mouse or keyboard for this long, the user is away. */
const AWAY_S = 120;
const isAway = async () => (await chrome.idle.queryState(AWAY_S)) === 'idle';
const autoRun = async () => (await chrome.storage.session.get(RUN_KEY))[RUN_KEY] as AutoRun | undefined;
async function endRun(end: RunEnd, last: { job?: RunJob; note?: string } = {}) {
  const run = await autoRun();
  if (!run) return;
  await chrome.storage.session.remove(RUN_KEY); // first: closing the tab below is not the user's doing
  const rest = restUntil(end, Date.now());
  await chrome.storage.session.set(Object.fromEntries(restsAfter(end, run).map((key) => [key, rest])));
  const other = run.reach ? 'looked for people to write to' : run.profile ? 'read your profile' : null;
  const upset = end === 'closed' || end === 'stopped';
  // Everything rests after those two, and a note says what went wrong, so the user should know, whatever the tab was there for.
  if (!other || upset || last.note) {
    const jobs = [...(run.jobs ?? []), ...(last.job ? [last.job] : [])].slice(-20);
    const how = last.note ?? (end === 'closed' ? 'The tab was closed.' : undefined);
    const note = other ? `${how ?? 'LinkedIn stepped in.'} That was while QwikApply ${other}.` : how;
    // A check or a warning rests for a day, which the page says already.
    const held = /\b(check|warning)\b/i.test(`${last.note ?? ''} ${last.job?.why ?? ''}`);
    const rests = upset && !held ? `LinkedIn work rests for ${end === 'closed' ? 'an hour' : 'three hours'} now.` : undefined;
    await api('/extension/linkedin/run', { method: 'POST', body: { jobs, note: [note, rests].filter(Boolean).join(' ') || undefined } }).catch(() => undefined);
  }
  // Where LinkedIn stepped in, the user should see it.
  if (end === 'done' || end === 'empty') await chrome.tabs.remove(run.tabId).catch(() => undefined);
}

/** The user allowed it in Settings: opens the next job in a tab of its own, when the server says one may start. */
let autoStarting: Promise<{ started: boolean; reason?: string }> | null = null;
async function autoStart(force = false): Promise<{ started: boolean; reason?: string }> {
  if (autoStarting) return autoStarting;
  autoStarting = autoStartInner(force).finally(() => {
    autoStarting = null;
  });
  return autoStarting;
}
async function autoStartInner(force = false): Promise<{ started: boolean; reason?: string }> {
  if (!(await store()).token) return { started: false, reason: 'Link this browser first.' };
  if (!(await chrome.permissions.contains({ origins: LINKEDIN_ORIGINS }))) return { started: false, reason: 'Connect LinkedIn first.' };
  const run = await autoRun();
  const rest = await chrome.storage.session.get([REST_KEY, REACH_REST_KEY, PROFILE_REST_KEY]);
  const step = (key: string) => nextStep(run, force ? undefined : (rest[key] as number | undefined), Date.now());
  if (step(REST_KEY) === 'replace') await endRun('done', { note: 'LinkedIn took too long.' });
  const active = await autoRun();
  const stepAfter = (key: string) => nextStep(active, force ? undefined : (rest[key] as number | undefined), Date.now());
  if (!force && stepAfter(PROFILE_REST_KEY) === 'start') {
    const { due } = (await api(`/extension/site-profile?away=${await isAway()}`).catch(() => ({ due: [] }))) as { due: string[] };
    if (due.includes('linkedin')) return openRun(profileUrl('top'), null, { profile: { step: 0, text: [], skills: [] } }).then(() => ({ started: true }));
  }
  if (stepAfter(REST_KEY) === 'start') {
    let status: EasyApplyStatus;
    try {
      status = (await api('/extension/easy-apply')) as EasyApplyStatus;
    } catch (e) {
      return { started: false, reason: (e as Error).message };
    }
    if (status.autoNow) {
      const retried = ((await chrome.storage.session.get(RETRIED_KEY))[RETRIED_KEY] as string[] | undefined) ?? [];
      const answered = status.retryUrl ? linkedInJobUrl(status.retryUrl) : null;
      const retry = answered && !retried.includes(answered) ? answered : null;
      if (retry) await chrome.storage.session.set({ [RETRIED_KEY]: withOpened(retried, retry) });
      // LinkedIn's own picks fit the user best; the search has the newest. They take turns.
      const url = retry ?? listToOpen(((await api('/extension/linkedin/discover')) as LinkedInQueue).searchUrl, await nextTurn(LIST_KEY));
      if (!isLinkedIn(url)) return { started: false, reason: 'No LinkedIn search URL available.' };
      if (force) await chrome.storage.session.remove(REST_KEY);
      await openRun(url, retry);
      return { started: true };
    }
    if (force) return { started: false, reason: status.reason || (status.auto ? 'LinkedIn auto-apply cannot start right now.' : 'Turn on "Apply by itself" in Settings first.') };
  }
  if (force && active) return { started: false, reason: 'LinkedIn auto-apply is already running.' };
  // Only run outreach/connection reach when Easy Apply isn't ready to start, so reach never starves applying.
  if (stepAfter(REACH_REST_KEY) === 'start') {
    const { task } = (await api('/extension/linkedin/reach').catch(() => ({ task: null }))) as { task: ReachTask | null };
    if (task && isLinkedIn(task.searchUrl)) return openRun(task.searchUrl, null, { reach: { task } }).then(() => ({ started: true }));
  }
  return { started: false, reason: 'Waiting between runs.' };
}
/** Counts up each time, across restarts of this script. */
async function nextTurn(key: string): Promise<number> {
  const turn = ((await chrome.storage.session.get(key))[key] as number | undefined) ?? 0;
  await chrome.storage.session.set({ [key]: turn + 1 });
  return turn;
}
/** LinkedIn draws the whole list of skills only in a tab that is in front. Never while the user is at the computer. */
async function toFront(tabId: number): Promise<number | undefined> {
  if (!(await isAway())) return undefined;
  const { windowId } = await chrome.tabs.get(tabId);
  const [before] = await chrome.tabs.query({ windowId, active: true });
  await chrome.tabs.update(tabId, { active: true });
  return before?.id;
}
async function openRun(url: string, job: string | null, task: Pick<AutoRun, 'reach' | 'profile'> = {}) {
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  await chrome.storage.session.set({ [RUN_KEY]: { tabId: tab.id, at: Date.now(), passed: 0, lastNavUrl: url, ...task } satisfies AutoRun });
  try {
    if (!task.reach && !task.profile) await setGoing(tab.id, job);
    await chrome.tabs.update(tab.id, { url });
  } catch (e) {
    await chrome.storage.session.remove(RUN_KEY);
    await chrome.tabs.remove(tab.id).catch(() => undefined);
    throw e;
  }
}

let govStartingPromise: Promise<{ started: boolean; reason?: string; job?: GovQueueJob }> | null = null;
async function startGovRun(id?: string): Promise<{ started: boolean; reason?: string; job?: GovQueueJob }> {
  if (govStartingPromise) return govStartingPromise;
  govStartingPromise = (async () => {
    const existing = await getGovRun();
    if (existing) {
      await chrome.tabs.update(existing.tabId, { active: true }).catch(() => undefined);
      return { started: true, job: existing.job };
    }
    const q = (await api('/extension/gov/queue')) as GovQueue;
    const eligible = q.jobs.filter((j) => isOfficialPage(j.applyUrl));
    const job = (id ? eligible.find((j) => j.id === id) : eligible[0]) ?? null;
    if (!job) return { started: false, reason: 'No open HTTPS official government jobs in queue.' };
    await api(`/extension/gov/jobs/${encodeURIComponent(job.id)}/status`, { method: 'PUT', body: { status: 'applying' } }).catch(() => undefined);
    const tab = await chrome.tabs.create({ url: job.applyUrl, active: true });
    if (tab.id) await setGovRun({ tabId: tab.id, job, queue: eligible, skippedIds: [] });
    return { started: true, job };
  })().finally(() => {
    govStartingPromise = null;
  });
  return govStartingPromise;
}
keepAlarm(chrome.alarms, 'linkedInAuto', TRY_EVERY_MIN);
chrome.tabs.onRemoved.addListener((tabId: number) => {
  void (async () => {
    if ((await autoRun())?.tabId === tabId) await endRun('closed');
  })();
});

async function runEasyApply(tabId: number) {
  // Right away: LinkedIn keeps loading things, and Chrome would otherwise wait for a quiet moment.
  await chrome.scripting.executeScript({ target: { tabId }, files: ['easyapply.js'], injectImmediately: true });
  await chrome.tabs.sendMessage(tabId, { type: 'qwik:easyapply' });
  return { ok: true };
}

/** The user opened a LinkedIn page, or moved to another job on it. Only after they connected LinkedIn. */
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string; url?: string }, tab: { url?: string; status?: string }) => {
  const url = change.url ?? tab.url;
  if (!isLinkedIn(url) || !(change.status === 'complete' || change.url)) return;
  void (async () => {
    if (!(await store()).token || !(await chrome.permissions.contains({ origins: LINKEDIN_ORIGINS }))) return;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['linkedin.js'] });
  })().catch(() => undefined);
});

/**
 * Where the script that asks is. On LinkedIn the tab's address: a job picked from the list changes it without loading a
 * new page, and Chrome keeps naming the address the page was loaded with.
 */
const pageAddress = (sender: Sender) => (sender.frameId === 0 && isLinkedIn(sender.url) && isLinkedIn(sender.tab?.url) ? sender.tab?.url : sender.url);

/** The page's address without its query, which can hold a session or application number. */
const bare = (href = '') => href.split(/[?#]/)[0];

/** The run of the tab that asks, when it is there to write to someone. */
async function reachRun(tabId?: number) {
  const run = await autoRun();
  if (!run?.reach?.task || run.tabId !== tabId) throw new Error('This tab has no such task.');
  const { reach } = run;
  return { task: run.reach.task, reach, save: (more: Partial<ReachRunState>) => chrome.storage.session.set({ [RUN_KEY]: { ...run, reach: { ...reach, ...more } } }) };
}

async function handle(req: Exclude<BgRequest, AccountRequest | VaultRequest | SiteRequest>, tabId?: number, senderUrl?: string): Promise<unknown> {
  switch (req.type) {
    case 'state': {
      const { token, apiBase } = await store();
      return { linked: !!token, apiBase, build: __QWIKAPPLY_BUILD__ };
    }
    case 'finishUpdate':
      // Chrome forgets the run when the extension restarts, so its tab has to go now.
      if (tabId !== undefined && (await autoRun())?.tabId === tabId) await endRun('done', { note: 'QwikApply was updated. The next look starts in a few minutes.' });
      setTimeout(() => chrome.runtime.reload(), 300); // after the answer has gone out
      return { reloading: true };
    case 'link': {
      const r = await api('/extension/devices', { method: 'POST', auth: false, body: buildLinkBody(req.code, req.consent) });
      await clearAccountState();
      await chrome.storage.local.set({ [TOKEN_KEY]: r.deviceToken });
      await syncLinkedIn().catch(() => undefined);
      return { linked: true };
    }
    case 'unlink':
      await chrome.storage.local.remove([TOKEN_KEY, 'activeTask']);
      await clearAccountState();
      return { linked: false };
    case 'setApiBase':
      await chrome.storage.local.set({ [BASE_KEY]: normalizeApiBase(req.apiBase) });
      return { ok: true };
    case 'tasks':
      return api('/extension/tasks');
    case 'pageStart': {
      const r = await api('/extension/page/start', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
      if (tabId !== undefined) await setPending(tabId, { applicationId: r.applicationId, pressed: false, at: Date.now() });
      return r;
    }
    case 'pageSubmit': {
      const r = await api(`/extension/page/${encodeURIComponent(req.applicationId)}/submit`, { method: 'POST', body: { url: req.url, round: req.round } });
      if (tabId !== undefined) await setPending(tabId, { applicationId: req.applicationId, pressed: true, at: Date.now() });
      return r;
    }
    case 'pageCheck':
      return api(`/extension/page/${encodeURIComponent(req.applicationId)}/check`, { method: 'POST', body: req.check });
    case 'pageResult': {
      const result = await reportPage(req.applicationId, req.outcome, req.pageUrl);
      if (tabId !== undefined) {
        if (req.outcome === 'not_sent') await setPending(tabId, { applicationId: req.applicationId, pressed: false, at: Date.now() });
        else {
          await clearPending(tabId);
          void checks.next(tabId, req.applicationId, req.outcome === 'submitted').catch(() => undefined);
        }
      }
      return result;
    }
    case 'checksStart':
      return checks.start();
    case 'checksSkip':
      if (tabId !== undefined && (await checks.has(tabId))) await clearPending(tabId);
      await checks.next(tabId, req.applicationId, false);
      return { ok: true };
    case 'checksStop':
      if (tabId !== undefined) await checks.stop(tabId);
      return { ok: true };
    case 'linkedInConnecting':
      await chrome.storage.session.set({ [CONNECTING_KEY]: true });
      return { ok: true };
    case 'linkedInSync':
      return syncLinkedIn();
    case 'linkedInState':
      return reportLinkedIn(req.state);
    case 'easyRun':
      if (tabId === undefined || !linkedInJobUrl(senderUrl ?? '')) throw new Error('Open a LinkedIn job first.');
      return runEasyApply(tabId);
    case 'easyStatus':
      return api(`/extension/easy-apply${req.url ? `?url=${encodeURIComponent(req.url)}` : ''}`);
    case 'linkedInDiscover':
      return api('/extension/linkedin/discover');
    case 'linkedInJob':
      await markOpened(req.url);
      return api('/extension/linkedin/job', { method: 'POST', body: { url: req.url, company: req.company, applyUrl: req.applyUrl, location: req.location } });
    case 'linkedInCompanyApply':
      return api('/extension/linkedin/company-apply', { method: 'POST', body: { url: req.url, applyUrl: req.applyUrl, company: req.company, auto: req.auto } });
    case 'linkedInKeep': {
      const { type: _type, ...body } = req;
      return api('/extension/linkedin/keep', { method: 'POST', body });
    }
    case 'linkedInPicks': {
      const run = await autoRun();
      if (tabId === undefined || run?.tabId !== tabId) throw new Error('This tab has no such task.');
      const turn = await nextTurn(PICK_KEY);
      const valid = req.urls.filter(isLinkedIn);
      const url = valid.length ? valid[turn % valid.length] : undefined;
      if (!url) throw new Error('That address is not on LinkedIn.');
      await chrome.storage.session.set({ [RUN_KEY]: { ...run, lastNavUrl: url } satisfies AutoRun });
      await setGoing(tabId, null);
      await chrome.tabs.update(tabId, { url });
      return { ok: true };
    }
    case 'linkedIn404': {
      const run = await autoRun();
      if (tabId === undefined || run?.tabId !== tabId) return { recovered: false };
      if (run.recovered404 || run.profile || run.reach) return { recovered: false, failedUrl: run.lastNavUrl };
      const { searchUrl } = (await api('/extension/linkedin/discover')) as LinkedInQueue;
      const fallback = isLinkedIn(searchUrl) ? searchUrl : 'https://www.linkedin.com/jobs/search/';
      await chrome.storage.session.set({ [RUN_KEY]: { ...run, recovered404: true, lastNavUrl: fallback } satisfies AutoRun });
      await setGoing(tabId, null);
      await chrome.tabs.update(tabId, { url: fallback });
      return { recovered: true, failedUrl: run.lastNavUrl };
    }
    case 'linkedInNext': {
      if (tabId === undefined || !isLinkedIn(senderUrl)) throw new Error('Open LinkedIn first.');
      const { searchUrl } = (await api('/extension/linkedin/discover')) as LinkedInQueue;
      if (!isLinkedIn(searchUrl)) throw new Error('That address is not on LinkedIn.');
      const run = await autoRun();
      if (run?.tabId === tabId) await chrome.storage.session.set({ [RUN_KEY]: { ...run, lastNavUrl: searchUrl } satisfies AutoRun });
      await setGoing(tabId, null);
      await chrome.tabs.update(tabId, { url: searchUrl });
      return { ok: true };
    }
    case 'linkedInNextRules': {
      const here = linkedInJobUrl(senderUrl ?? '');
      if (!here) throw new Error('Open a LinkedIn job first.');
      const [facts, status] = (await Promise.all([
        api('/extension/linkedin/job', { method: 'POST', body: { url: here } }),
        api('/extension/easy-apply'),
      ])) as [LinkedInJobFacts, EasyApplyStatus];
      return { opened: await opened(), roles: facts.profile?.roles ?? [], recentCompanies: facts.recentCompanies ?? [], rules: status.rules, anySite: true } satisfies NextJobRules;
    }
    case 'linkedInGoing':
      if (tabId === undefined || !isLinkedIn(senderUrl)) throw new Error('Open LinkedIn first.');
      await setGoing(tabId, req.url);
      return { ok: true };
    case 'linkedInArrived': {
      if (tabId === undefined) return { ask: null };
      const ask = arrival((await chrome.storage.session.get(GOING_KEY))[GOING_KEY] as Going | undefined, tabId, req.url, Date.now());
      if (ask) await chrome.storage.session.remove(GOING_KEY);
      return { ask };
    }
    case 'wait':
      await new Promise((r) => setTimeout(r, Math.min(req.ms, MAX_WAIT_MS)));
      return { ok: true };
    case 'autoRun?':
      return { auto: tabId !== undefined && (await autoRun())?.tabId === tabId };
    case 'autoStartNow':
      return autoStart(true);
    case 'autoPassed': {
      const run = await autoRun();
      if (!run || run.tabId !== tabId) return { more: false };
      if (req.url) await markOpened(req.url);
      await chrome.storage.session.set({ [RUN_KEY]: { ...run, passed: run.passed + 1, jobs: [...(run.jobs ?? []), ...(req.job ? [req.job] : [])] } });
      return { more: run.passed + 1 < MAX_PASSED };
    }
    case 'autoAdvance': {
      const run = await autoRun();
      if (!run || run.tabId !== tabId) return { ok: false };
      if (req.url) await markOpened(req.url);
      if (req.job) await chrome.storage.session.set({ [RUN_KEY]: { ...run, jobs: [...(run.jobs ?? []), req.job] } });
      return { ok: true };
    }
    case 'autoEnd':
      if ((await autoRun())?.tabId === tabId) await endRun(req.end, { job: req.job, note: req.note });
      return { ok: true };
    case 'reachTask': {
      const run = await autoRun();
      return (run && run.tabId === tabId && run.reach) || { task: null };
    }
    case 'reachClaim': {
      const { task, save } = await reachRun(tabId);
      const r = await api('/extension/linkedin/reach/claim', { method: 'POST', body: { kind: req.kind, applicationId: task.applicationId, profileUrl: req.profileUrl, name: req.name } });
      await save({ claim: { id: r.id, name: req.name, text: r.text } });
      return { text: r.text };
    }
    case 'reachPerson':
      await (await reachRun(tabId)).save({ person: req.person });
      return { ok: true };
    case 'reachPlain':
      await (await reachRun(tabId)).save({ plain: true });
      return { ok: true };
    case 'reachResult': {
      const { claim } = (await reachRun(tabId)).reach;
      return claim ? api(`/extension/linkedin/reach/${encodeURIComponent(claim.id)}/result`, { method: 'POST', body: { outcome: req.outcome } }) : { ok: true };
    }
    case 'reachNone': {
      const { task } = await reachRun(tabId);
      return api('/extension/linkedin/reach/none', { method: 'POST', body: { kind: task.orRequest ? 'any' : task.kind, applicationId: task.applicationId } });
    }
    case 'profileStep': {
      const run = await autoRun();
      return { step: run?.profile && run.tabId === tabId ? PROFILE_STEPS[run.profile.step] : null };
    }
    case 'profilePart': {
      const run = await autoRun();
      if (!run?.profile || run.tabId !== tabId || PROFILE_STEPS[run.profile.step] !== req.step) return { ok: false };
      const profile: ProfileRunState = { ...run.profile, step: run.profile.step + 1, text: [...run.profile.text, req.text], ...(req.skills ? { skills: req.skills, partial: req.partial } : {}) };
      const next = PROFILE_STEPS[profile.step];
      if (next === 'skills') profile.from = await toFront(tabId);
      else if (profile.from) {
        await chrome.tabs.update(profile.from, { active: true }).catch(() => undefined);
        profile.from = undefined;
      }
      if (next) {
        const nextUrl = profileUrl(next);
        await chrome.storage.session.set({ [RUN_KEY]: { ...run, profile, lastNavUrl: nextUrl } satisfies AutoRun });
        await chrome.tabs.update(tabId, { url: nextUrl });
        return { ok: true };
      }
      const saved = await api('/extension/site-profile', { method: 'PUT', body: { site: 'linkedin', text: profile.text.join('\n\n').slice(0, 60_000), skills: profile.skills.slice(0, 200), partial: !!profile.partial } }).then(() => true, () => false);
      await endRun(saved ? 'done' : 'empty');
      return { ok: true };
    }
    case 'linkedInHold':
      return api('/extension/linkedin/hold', { method: 'POST', body: { reason: req.reason } });
    case 'easySubmit':
      return api(`/extension/easy-apply/${encodeURIComponent(req.applicationId)}/submit`, { method: 'POST' });
    case 'easyStart':
      return api('/extension/easy-apply/start', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
    case 'easyResult':
      return api(`/extension/easy-apply/${encodeURIComponent(req.applicationId)}/result`, {
        method: 'POST',
        body: { outcome: req.outcome, reason: req.reason, ...(req.questions?.length ? { questions: req.questions.slice(0, 60) } : {}) },
      });
    case 'resumeFile':
      return fetchResume(req.applicationId);
    case 'govForm':
      return api('/extension/gov/form', { method: 'POST', body: { url: bare(senderUrl), fields: req.fields } });
    case 'govPlan':
      return api('/extension/gov/plan', { method: 'POST', body: { url: bare(senderUrl), fields: req.fields, uploads: req.uploads } });
    case 'govFile':
      return fetchGovFile(req.id, bare(senderUrl));
    case 'govQueue':
      return api('/extension/gov/queue');
    case 'govStatus':
      return api(`/extension/gov/jobs/${encodeURIComponent(req.id)}/status`, { method: 'PUT', body: { status: req.status } });
    case 'govRunState': {
      const run = await getGovRun();
      return (run ? { active: true, tabId: run.tabId, job: run.job, skippedIds: run.skippedIds } : { active: false }) satisfies GovRunState;
    }
    case 'govRunStop':
      await clearGovRun();
      return { stopped: true };
    case 'govRunStart': {
      if (tabId !== undefined) throw new Error('Start government auto-apply from the extension popup.');
      return startGovRun(req.id);
    }
    case 'govRunNext': {
      const run = await getGovRun();
      if (!run) return { done: true, message: 'No active government job queue.' };
      if (tabId !== undefined && tabId !== run.tabId) throw new Error('This tab is not the active government job tab.');
      const skippedIds = [...new Set([...run.skippedIds, run.job.id])];
      if (req.outcome === 'applied') {
        await api(`/extension/gov/jobs/${encodeURIComponent(run.job.id)}/status`, { method: 'PUT', body: { status: 'applied' } });
      }
      // Walk the snapshotted queue so flipping job 1 to 'applying' doesn't shrink an open-jobs run to [job1].
      const next = run.queue.find((j) => j.id !== run.job.id && !skippedIds.includes(j.id) && isOfficialPage(j.applyUrl)) ?? null;
      if (!next) {
        await clearGovRun();
        return { done: true, message: 'All queued government jobs processed.' };
      }
      await api(`/extension/gov/jobs/${encodeURIComponent(next.id)}/status`, { method: 'PUT', body: { status: 'applying' } }).catch(() => undefined);
      await setGovRun({ tabId: run.tabId, job: next, queue: run.queue, skippedIds });
      const origin = `${new URL(next.applyUrl).origin}/*`;
      const hasPerm = await chrome.permissions.contains({ origins: [origin] });
      await chrome.tabs.update(run.tabId, { url: next.applyUrl, active: true });
      return { done: false, job: next, needsPermission: !hasPerm };
    }
    case 'analyzePage':
      return api('/extension/analyze', { method: 'POST', body: req.snapshot });
    case 'answers':
      return api('/extension/answers', { method: 'POST', body: { url: req.url, fields: req.fields, applicationId: req.applicationId, round: req.round } });
    case 'saveAnswers':
      return api('/extension/answers/save', { method: 'POST', body: { answers: req.answers } });
    case 'saveJob':
      return api('/extension/save-job', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
    case 'result':
      return api(`/extension/tasks/${encodeURIComponent(req.applicationId)}/result`, {
        method: 'POST',
        body: { outcome: req.outcome, pageUrl: req.pageUrl },
      });
  }
}

chrome.runtime.onMessage.addListener((msg: BgRequest, sender: Sender, sendResponse: (r: BgResponse) => void) => {
  const run = isVaultRequest(msg) ? accounts.manage(msg, sender) : isAccountRequest(msg) ? accounts.account(msg, sender) : isSiteRequest(msg) ? sites.handle(msg, sender) : handle(msg, sender.tab?.id, pageAddress(sender));
  run.then(
    (data) => sendResponse({ ok: true, data }),
    (err: Error) => sendResponse({ ok: false, error: err.message }),
  );
  return true;
});

/** The tab of an application moved on: only then, and only that tab, is looked at again. */
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }) => {
  if (change.status !== 'complete') return;
  void (async () => {
    const pending = await pendingFor(tabId);
    if (!pending) return checks.loaded(tabId);
    let page: { sent: boolean } | null = null;
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      page = await chrome.tabs.sendMessage(tabId, { type: 'qwik:sent?' });
    } catch {
      /* the tab went to a site we have no access to */
    }
    const { report, forget } = afterLoad(pending, page);
    if (forget) await clearPending(tabId);
    if (!report) return checks.loaded(tabId); // the same form again, or its next page
    await reportPage(pending.applicationId, report);
    const text = report === 'submitted' ? 'Sent, and recorded in QwikApply.' : 'Submit was pressed, but the site showed no confirmation. Check your email or the company’s site before trying again.';
    await chrome.tabs.sendMessage(tabId, { type: 'qwik:notice', text }).catch(() => undefined);
    await checks.next(tabId, pending.applicationId, report === 'submitted');
  })().catch(() => undefined);
});
/** Each tab starts by itself once for a job; after that the panel's own button fills again. */
const startedKey = (tabId: number) => `started:${tabId}`;
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }, tab: { url?: string }) => {
  if (change.status !== 'complete' || !tab.url) return;
  const url = tab.url;
  void (async () => {
    if ((await chrome.storage.local.get(AUTO_FILL_KEY))[AUTO_FILL_KEY] !== true || !(await store()).token || (await checks.has(tabId))) return;
    // Asked before our server is: only sites the user allowed.
    if (!/^https:/.test(url) || !(await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] }))) return;
    const task = taskFor((await api('/extension/tasks')).tasks as Task[], url);
    if (!task) return;
    const key = startedKey(tabId);
    if ((await chrome.storage.session.get(key))[key] === url) return;
    await chrome.storage.session.set({ [key]: url });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'qwik:fill' });
  })().catch(() => undefined);
});
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }, tab: { url?: string }) => {
  if (change.status !== 'complete' || !tab.url) return;
  const url = tab.url;
  void (async () => {
    const run = await getGovRun();
    if (!run || run.tabId !== tabId) return;
    await govInject(tabId, run.job, url);
  })().catch(() => undefined);
});
chrome.tabs.onRemoved.addListener((tabId: number) => void chrome.storage.session.remove(startedKey(tabId)));
chrome.tabs.onRemoved.addListener((tabId: number) => void clearPending(tabId));
chrome.tabs.onRemoved.addListener((tabId: number) => void getGovRun().then((r) => (r?.tabId === tabId ? clearGovRun() : undefined)));
