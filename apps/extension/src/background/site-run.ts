/**
 * Applying on job sites such as Instahyre without a press, for a user who turned that on after its warning. One site and
 * one job at a time, in a tab of its own that the user can see and close. The server says whether a job may start now.
 */
import { SITES, siteOf, type SiteFacts, type SiteId, type SiteRequest } from '../shared/sites';
import type { Sender } from '../vault/service';
import { nextStep, type RunEnd } from './auto-run';

/** Shorter retry rests for job sites so a throttled tab or empty scan never stalls for an hour. */
const SITE_REST_MIN: Record<RunEnd, number> = { done: 0, empty: 10, closed: 30, stopped: 180 };
export const siteRestUntil = (how: RunEnd, now: number) => now + SITE_REST_MIN[how] * 60_000;

const RUN = 'siteRun';
const SITE_CURSOR = 'siteCursor';
const seenKey = (site: SiteId) => `siteSeen:${site}`;
const MAX_SEEN = 1500;
const STATE = 'siteState';
const RECHECK_MS = 60 * 60_000;
/** Pages of earlier applications that told nothing. */
const gaveUpKey = (site: SiteId) => `siteGaveUp:${site}`;
/** Times one page is opened in a run: a job that was taken down leads elsewhere. */
const MAX_VISITS = 2;
const restKey = (site: SiteId) => `siteRest:${site}`;

interface SiteRun {
  site: SiteId;
  tabId: number;
  at: number;
  /** Set when the tab is there to read the user's own profile. */
  profile?: boolean;
  /** The application begun last in this tab. */
  started?: { applicationId: string; url: string };
  /** Apply was pressed for it and its outcome is not known: the page may have changed right after. */
  pending?: { applicationId: string; url: string };
  visits?: Record<string, number>;
}

type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<any>;

/** Runs in the page itself: Instahyre keeps the address of the open job in AngularJS scope (or modal links). */
function openJobPath(): string | null {
  type NgScope = {
    opp?: { id?: number | string; opportunity_url?: string; job?: { id?: number | string; opportunity_url?: string } };
    opportunity?: { id?: number | string; opportunity_url?: string; job?: { id?: number | string; opportunity_url?: string } };
    job?: { id?: number | string; opportunity_url?: string };
    opportunity_url?: string;
    $parent?: NgScope | null;
  };
  type NgEl = { scope?: () => NgScope | undefined; isolateScope?: () => NgScope | undefined };
  const ng = (window as unknown as { angular?: { element: (e: Element | null) => NgEl } }).angular;

  const fromScope = (start: NgScope | undefined | null): string | null => {
    let s: NgScope | undefined | null = start;
    for (let depth = 0; s && depth < 6; depth++, s = s.$parent) {
      const url =
        s.opp?.job?.opportunity_url ??
        s.opportunity?.job?.opportunity_url ??
        s.job?.opportunity_url ??
        s.opp?.opportunity_url ??
        s.opportunity?.opportunity_url ??
        s.opportunity_url;
      if (typeof url === 'string' && url.trim()) return url.trim();
      const id = s.opp?.job?.id ?? s.opportunity?.job?.id ?? s.job?.id ?? s.opp?.id ?? s.opportunity?.id;
      if (typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id))) return `/job-${id}/`;
    }
    return null;
  };

  const selectors = [
    '.application-modal-wrap .bar-actions .apply',
    '.application-modal-wrap .btn-primary.new-btn',
    '.modal.in .btn-primary.new-btn',
    '.modal.show .btn-primary.new-btn',
    '.application-modal-wrap',
    '.modal.in',
    '.modal.show',
    '.modal-dialog',
    '.modal-content',
    '[role="dialog"]',
  ];
  if (ng?.element) {
    for (const sel of selectors) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        try {
          const wrapped = ng.element(el);
          const got = fromScope(wrapped.scope?.()) ?? fromScope(wrapped.isolateScope?.());
          if (got) return got;
        } catch {
          // keep trying other modal elements
        }
      }
    }
  }
  for (const sel of ['.application-modal-wrap', '.modal.in', '.modal.show', '.modal-dialog', '.modal-content', '[role="dialog"]']) {
    for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>(`${sel} a[href*="/job-"]`))) {
      const href = link.getAttribute('href')?.trim();
      if (href) return href;
    }
  }
  return null;
}

/** Runs in the page itself: the addresses of the jobs in the list, in order. */
function listedPaths(): (string | null)[] {
  const ng = (window as unknown as { angular?: { element: (e: Element) => { scope?: () => { opp?: { job?: { opportunity_url?: string } } } | undefined } } }).angular;
  return Array.from(document.querySelectorAll('#employer-profile-opportunity')).map((el) => ng?.element(el).scope?.()?.opp?.job?.opportunity_url ?? null);
}

export function jobAddress(site: SiteId, path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const raw = path.trim();
  if (!raw || raw.includes('..')) return null;
  if (site === 'instahyre') {
    if (/^\/job-\d+[\w.-]*\/?$/.test(raw)) return new URL(raw, SITES[site].start).href;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || !SITES[site].hosts.includes(u.hostname.toLowerCase())) return null;
      return /^\/job-\d+[\w.-]*\/?$/.test(u.pathname) ? `${u.origin}${u.pathname}` : null;
    } catch {
      return null;
    }
  }
  try {
    const u = new URL(raw, SITES[site].start);
    return u.protocol === 'https:' && SITES[site].hosts.includes(u.hostname.toLowerCase()) ? u.href : null;
  } catch {
    return null;
  }
}

export function createSiteRunner(api: Api, linked: () => Promise<boolean>) {
  const session = chrome.storage.session;
  const current = async () => {
    const run = (await session.get(RUN))[RUN] as SiteRun | undefined;
    if (!run) return undefined;
    if (typeof chrome.tabs.get === 'function') {
      const exists = await chrome.tabs.get(run.tabId).then(() => true, () => false);
      if (!exists) {
        await session.remove(RUN);
        return undefined;
      }
    }
    return run;
  };
  const may = async (site: SiteId) => (await linked()) && ((await chrome.permissions.contains({ origins: SITES[site].origins })) as boolean);

  async function end(how: RunEnd) {
    const run = await current();
    if (!run) return;
    await session.remove(RUN); // first: closing the tab below is not the user's doing
    await session.set({ [restKey(run.site)]: siteRestUntil(how, Date.now()) });
    // Where the site stepped in, the user should see it.
    if (how === 'done' || how === 'empty') await chrome.tabs.remove(run.tabId).catch(() => undefined);
  }

  let opening: Promise<void> | null = null;
  let ticking: Promise<void> | null = null;

  async function tick(): Promise<void> {
    if (ticking) return ticking;
    ticking = tickInner().finally(() => {
      ticking = null;
    });
    return ticking;
  }

  async function tickInner() {
    if (opening) return;
    const run = await current();
    if (run) return nextStep(run as never, undefined, Date.now()) === 'replace' ? end('empty') : undefined;
    const sites: SiteId[] = [];
    for (const site of Object.keys(SITES) as SiteId[]) {
      const rest = (await session.get(restKey(site)))[restKey(site)] as number | undefined;
      if ((await may(site)) && nextStep(undefined, rest, Date.now()) === 'start') sites.push(site);
    }
    if (!sites.length) return;
    const { due } = (await api('/extension/site-profile').catch(() => ({ due: [] }))) as { due: string[] };
    const toRead = sites.find((id) => due.includes(id));
    if (toRead) return open(toRead, true);
    const facts = (await api('/extension/site-apply')) as SiteFacts;
    const allowed = sites.filter((id) => facts.sites.some((s) => s.site === id && s.allowed));
    if (!allowed.length) return;
    const cursor = ((await session.get(SITE_CURSOR))[SITE_CURSOR] as number | undefined) ?? 0;
    const site = allowed[cursor % allowed.length];
    await session.set({ [SITE_CURSOR]: (cursor + 1) % allowed.length });
    await open(site, false);
  }

  async function open(site: SiteId, profile: boolean): Promise<void> {
    if (opening) return opening;
    opening = (async () => {
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
      await session.set({ [RUN]: { site, tabId: tab.id, at: Date.now(), ...(profile ? { profile } : {}) } satisfies SiteRun });
      try {
        await chrome.tabs.update(tab.id, { url: profile ? SITES[site].profile : SITES[site].start });
      } catch (e) {
        await session.remove(RUN);
        await chrome.tabs.remove(tab.id).catch(() => undefined);
        throw e;
      }
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  async function closed(tabId: number) {
    if ((await current())?.tabId === tabId) await end('closed');
  }

  async function loaded(tabId: number, href: string | undefined) {
    const site = siteOf(href);
    if (site && (await may(site))) await chrome.scripting.executeScript({ target: { tabId }, files: [SITES[site].script] });
  }

  async function reportState(site: SiteId, signedIn: boolean) {
    const key = `${STATE}:${site}`;
    const seen = (await session.get(key))[key] as { signedIn: boolean; at: number } | undefined;
    if (seen?.signedIn === signedIn && Date.now() - seen.at < RECHECK_MS) return { ok: true };
    await api(`/extension/site-apply/${site}/signed-in`, { method: 'PUT', body: { signedIn } });
    await session.set({ [key]: { signedIn, at: Date.now() } });
    return { ok: true };
  }

  async function runNow(site: SiteId): Promise<{ started: boolean; reason?: string }> {
    if (opening) return { started: false, reason: 'Already starting a job-site tab.' };
    if (!(await may(site))) return { started: false, reason: `Connect ${SITES[site].name} first.` };
    const run = await current();
    if (run && nextStep(run as never, undefined, Date.now()) !== 'replace') {
      return { started: false, reason: `Already running on ${SITES[run.site].name}.` };
    }
    const facts = (await api('/extension/site-apply')) as SiteFacts;
    const status = facts.sites.find((s) => s.site === site);
    if (!status?.allowed) return { started: false, reason: status?.reason || `Applying on ${SITES[site].name} is not allowed right now.` };
    await session.remove(restKey(site));
    await open(site, false);
    return { started: true };
  }

  async function handle(req: SiteRequest, sender: Sender): Promise<unknown> {
    if (req.type === 'siteFacts') return api('/extension/site-apply');
    if (req.type === 'siteRunNow') return runNow(req.site);
    const site = siteOf(sender.url);
    const tabId = sender.tab?.id;
    if (!site || tabId === undefined || sender.frameId !== 0) throw new Error('This page is not one QwikApply works on.');
    if (req.type === 'siteState') return reportState(site, req.signedIn);
    const run = await current();
    const mine = run?.tabId === tabId && run.site === site;
    if (req.type === 'siteTask') {
      if (!mine) return null;
      if (run.profile) return { profile: true };
      const key = seenKey(site);
      const seen = ((await chrome.storage.local.get(key))[key] as string[] | undefined) ?? [];
      const facts = (await api('/extension/site-apply')) as SiteFacts;
      if (site === 'instahyre') return { facts, seen };
      const gaveUp = ((await chrome.storage.local.get(gaveUpKey(site)))[gaveUpKey(site)] as string[] | undefined) ?? [];
      const may = (url: string) => (run.visits?.[url] ?? 0) < MAX_VISITS;
      const open = (facts.unfinished ?? []).filter((u) => u.site === site && !gaveUp.includes(u.url) && may(u.url));
      const last = run.pending && may(run.pending.url) ? { ...run.pending, pressed: true, latest: true } : null;
      return { facts, seen, check: last ?? open.find((u) => u.pressed) ?? null, retry: open.filter((u) => !u.pressed).map(({ applicationId, url }) => ({ applicationId, url })) };
    }
    if (!mine) throw new Error('This tab has no such task.');
    const path = `/extension/site-apply/${site}`;
    const note = async (o: Partial<SiteRun>) => session.set({ [RUN]: { ...run, ...o } });
    switch (req.type) {
      case 'siteProfile':
        return api('/extension/site-profile', { method: 'PUT', body: { site, text: req.text, skills: req.skills } });
      case 'siteSeen': {
        const key = seenKey(site);
        const seen = ((await chrome.storage.local.get(key))[key] as string[] | undefined) ?? [];
        await chrome.storage.local.set({ [key]: [...seen.filter((k) => k !== req.key), req.key].slice(-MAX_SEEN) });
        return { ok: true };
      }
      case 'siteJobUrl': {
        if (site !== 'instahyre') return { url: jobAddress(site, sender.url) };
        const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: openJobPath });
        return { url: jobAddress(site, r?.result) };
      }
      case 'siteListed': {
        const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: listedPaths });
        return { urls: (Array.isArray(r?.result) ? r.result : []).map((p: unknown) => jobAddress(site, p)) };
      }
      case 'siteGoing': {
        const url = jobAddress(site, req.url);
        if (!url) throw new Error('That is not a page of this site.');
        await note({ visits: { ...run.visits, [url]: (run.visits?.[url] ?? 0) + 1 } });
        return { url };
      }
      case 'siteGiveUp': {
        const key = gaveUpKey(site);
        const gaveUp = ((await chrome.storage.local.get(key))[key] as string[] | undefined) ?? [];
        await chrome.storage.local.set({ [key]: [...gaveUp.filter((u) => u !== req.url), req.url].slice(-MAX_SEEN) });
        return { ok: true };
      }
      case 'siteStart': {
        const begun = await api(`${path}/start`, { method: 'POST', body: { url: req.url, title: req.title, company: req.company, location: req.location } });
        await note({ started: { applicationId: begun.applicationId, url: req.url } });
        return begun;
      }
      case 'siteSubmit': {
        const claimed = await api(`${path}/${encodeURIComponent(req.applicationId)}/submit`, { method: 'POST' });
        // Its page is opened afresh after the press, so how often it was opened before does not count.
        if (run.started?.applicationId === req.applicationId) await note({ pending: run.started, visits: { ...run.visits, [run.started.url]: 0 } });
        return claimed;
      }
      case 'siteResult':
        if (run.pending?.applicationId === req.applicationId) await note({ pending: undefined });
        return api(`${path}/${encodeURIComponent(req.applicationId)}/result`, { method: 'POST', body: { ...req.result, ...(req.result.questions ? { questions: req.result.questions.slice(0, 60) } : {}) } });
      case 'siteHold':
        return api(`${path}/hold`, { method: 'POST', body: { reason: req.reason } });
      case 'siteEnd':
        await end(req.end);
        return { ok: true };
    }
  }

  return { tick, closed, loaded, handle };
}
