/**
 * Applying on job sites such as Instahyre without a press, for a user who turned that on after its warning. One site and
 * one job at a time, in a tab of its own that the user can see and close. The server says whether a job may start now.
 */
import { SITES, siteOf, type SiteFacts, type SiteId, type SiteRequest } from '../shared/sites';
import type { Sender } from '../vault/service';
import { nextStep, restUntil, type RunEnd } from './auto-run';

const RUN = 'siteRun';
const SITE_CURSOR = 'siteCursor';
const seenKey = (site: SiteId) => `siteSeen:${site}`;
const MAX_SEEN = 1500;
const STATE = 'siteState';
const RECHECK_MS = 60 * 60_000;
const restKey = (site: SiteId) => `siteRest:${site}`;

interface SiteRun {
  site: SiteId;
  tabId: number;
  at: number;
  /** Set when the tab is there to read the user's own profile. */
  profile?: boolean;
}

type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<any>;

/** Runs in the page itself: Instahyre keeps the address of the open job in its own script, not in the page. */
function openJobPath(): string | null {
  const ng = (window as unknown as { angular?: { element: (e: Element | null) => { scope: () => { opp?: { job?: { opportunity_url?: string } } } | undefined } } }).angular;
  return ng?.element(document.querySelector('.application-modal-wrap .bar-actions .apply')).scope()?.opp?.job?.opportunity_url ?? null;
}

export function jobAddress(site: SiteId, path: unknown): string | null {
  if (typeof path !== 'string') return null;
  if (site === 'instahyre') return /^\/job-\d+[\w-]*\/?$/.test(path) ? new URL(path, SITES[site].start).href : null;
  try {
    const u = new URL(path, SITES[site].start);
    return u.protocol === 'https:' && SITES[site].hosts.includes(u.hostname.toLowerCase()) ? u.href : null;
  } catch {
    return null;
  }
}

export function createSiteRunner(api: Api, linked: () => Promise<boolean>) {
  const session = chrome.storage.session;
  const current = async () => (await session.get(RUN))[RUN] as SiteRun | undefined;
  const may = async (site: SiteId) => (await linked()) && ((await chrome.permissions.contains({ origins: SITES[site].origins })) as boolean);

  async function end(how: RunEnd) {
    const run = await current();
    if (!run) return;
    await session.remove(RUN); // first: closing the tab below is not the user's doing
    await session.set({ [restKey(run.site)]: restUntil(how, Date.now()) });
    // Where the site stepped in, the user should see it.
    if (how === 'done' || how === 'empty') await chrome.tabs.remove(run.tabId).catch(() => undefined);
  }

  async function tick() {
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

  async function open(site: SiteId, profile: boolean) {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    await session.set({ [RUN]: { site, tabId: tab.id, at: Date.now(), ...(profile ? { profile } : {}) } satisfies SiteRun });
    await chrome.tabs.update(tab.id, { url: profile ? SITES[site].profile : SITES[site].start });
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
      return { facts: await api('/extension/site-apply'), seen };
    }
    if (!mine) throw new Error('This tab has no such task.');
    const path = `/extension/site-apply/${site}`;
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
      case 'siteStart':
        return api(`${path}/start`, { method: 'POST', body: { url: req.url, title: req.title, company: req.company, location: req.location } });
      case 'siteSubmit':
        return api(`${path}/${encodeURIComponent(req.applicationId)}/submit`, { method: 'POST' });
      case 'siteResult':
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
