/**
 * Pure helpers and runner for job boards (Naukri, Foundit) in the user's own signed-in browser tab.
 * Follows the exact same contract as instahyre.ts / instahyre-flow.ts: no chrome.* imports in pure helpers,
 * zero job-text sent to the server, claim-before-click submit, 24h hold on captcha/warning.
 *
 * Note: selectors match common semantic patterns on Naukri/Foundit and are unit-tested on fixture DOMs;
 * verify against the live logged-in sites before heavy unattended runs.
 */
import { checkEligibility } from '../shared/eligibility';
import { keywordProblem } from '../shared/linkedin';
import { roleFit, scoreByRules } from '../shared/rules';
import { SITES, type SiteFacts, type SiteId, type SiteRequest, type SiteResult } from '../shared/sites';
import type { AnswerResult, FieldDescriptor } from '../shared/types';
import { runAutofill } from './autofill';
import { banner } from './banner';
import { collectFields, hasValue, queryControls } from './dom';
import { detectBlocker } from './easy-apply';
import { GOOD_FIT } from './job-verdict';
import { send, sleep } from './next-job';
import { humanCheckOpen, isShown } from './page';

export type BoardSiteId = 'naukri' | 'foundit';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const shown = <T extends Element>(root: ParentNode, sel: string) =>
  Array.from(root.querySelectorAll<T & HTMLElement>(sel)).filter(isShown);

export interface BoardConfig {
  jobLinkRe: RegExp;
  loginPathRe: RegExp;
  signedInSel: string;
  appliedRe: RegExp;
}

export const BOARD_CONFIG: Record<BoardSiteId, BoardConfig> = {
  naukri: {
    jobLinkRe: /\/job-listings-/i,
    loginPathRe: /^\/nlogin\b|^\/login\b/i,
    signedInSel: 'a[href*="/mnjuser/profile"], a[href*="/mnjuser/recommendedjobs"], .nI-gNb-drawer',
    appliedRe: /application sent|successfully applied|you(?:'ve| have) applied|applied successfully/i,
  },
  foundit: {
    jobLinkRe: /\/job\/[a-z0-9-]+-\d+/i,
    loginPathRe: /^\/rio\/login\b|^\/login\b/i,
    signedInSel: 'a[href*="/seeker/profile"], a[href*="/seeker/dashboard"]',
    appliedRe: /application sent|successfully applied|you(?:'ve| have) applied|applied successfully/i,
  },
};

export interface BoardCard {
  key: string;
  url: string;
  title: string;
  company: string;
  location: string;
  applied: boolean;
}

export interface BoardJob {
  url: string;
  title: string;
  company: string;
  location: string;
  text: string;
  apply: HTMLElement | null;
}

const LOCKED_RE = /too many requests|your account (is|has been) (temporarily )?(blocked|suspended|restricted|disabled|deactivated|locked)|unusual (activity|traffic)|access denied|sorry, you have been blocked/i;

export function boardWall(doc: Document): 'login_wall' | 'captcha' | 'warning' | null {
  if (humanCheckOpen(doc)) return 'captcha';
  const wall = detectBlocker(doc);
  if (wall) return wall;
  const outside = shown(doc, 'h1, h2, h3, .toast, .alert, .notification, .modal-title');
  return LOCKED_RE.test([doc.title, ...outside.map((e) => e.textContent)].join(' ')) ? 'warning' : null;
}

export function boardSignedIn(site: BoardSiteId, doc: Document, path: string): boolean | null {
  const cfg = BOARD_CONFIG[site];
  if (cfg.loginPathRe.test(path)) return false;
  if (doc.querySelector(cfg.signedInSel)) return true;
  return doc.querySelector('a[href*="login"]') ? false : null;
}

export function readBoardCards(site: BoardSiteId, doc: Document, baseHref: string): BoardCard[] {
  const cfg = BOARD_CONFIG[site];
  const seen = new Set<string>();
  return shown(doc, 'a[href]').flatMap((a) => {
    const raw = a.getAttribute('href');
    if (!raw) return [];
    let url: URL;
    try {
      url = new URL(raw, baseHref);
    } catch {
      return [];
    }
    if (url.protocol !== 'https:' || !SITES[site].hosts.includes(url.hostname.toLowerCase()) || !cfg.jobLinkRe.test(url.pathname)) return [];
    const cleanUrl = `${url.origin}${url.pathname}`;
    if (seen.has(cleanUrl)) return [];
    const title = norm(a.textContent);
    if (!title || title.length > 200) return [];
    const card = a.closest('article, [class*="jobTuple"], [class*="job-card"], [class*="srp-jobtuple"], [data-job-id], li') ?? a.parentElement;
    const company = norm(card?.querySelector('[class*="comp-name"], [class*="companyName"], [class*="company"], a[href*="-jobs-"]')?.textContent) || 'Unknown';
    const location = norm(card?.querySelector('[class*="loc"], [class*="location"]')?.textContent);
    const statusText = Array.from(card?.querySelectorAll('button, [role="status"], [class*="applied"], [class*="status"], [class*="badge"]') ?? [])
      .map((el) => norm(el.textContent))
      .join(' ');
    const applied = /\bapplied\b/i.test(statusText);
    seen.add(cleanUrl);
    return [{ key: `${company} - ${title}`, url: cleanUrl, title, company, location, applied }];
  });
}

export function readBoardJob(doc: Document, url: string): BoardJob | null {
  const title = norm(shown(doc, 'h1').at(0)?.textContent);
  if (!title) return null;
  const company = norm(shown(doc, '[class*="jd-header-comp-name"], [class*="company-name"], [class*="companyName"], [class*="comp-name"]').at(0)?.textContent);
  const location = norm(shown(doc, '[class*="jd-header-loc"], [class*="location"], [class*="loc"]').at(0)?.textContent);
  const descEl = shown(doc, '[class*="job-desc"], [class*="jobDescription"], [id*="job-desc"], main, article').at(0);
  const text = norm(descEl?.innerText ?? descEl?.textContent);
  if (!company || text.length < 40) return null;
  const apply = shown(doc, 'button, a').find((b) => /^(apply|apply now|quick apply|easy apply)$/i.test(norm(b.textContent)) && !(b as HTMLButtonElement).disabled) ?? null;
  return { url, title, company, location, text, apply };
}

export function boardWorthOpening(card: BoardCard, facts: SiteFacts, seen: ReadonlySet<string>): boolean {
  if (card.applied || seen.has(card.url) || seen.has(card.key)) return false;
  if (facts.profile?.roles.length && roleFit(card.title, facts.profile.roles) < 1) return false;
  return checkEligibility({ title: card.title, description: '' }, facts.rules).eligible && !keywordProblem(card.key, { ...facts.rules, includeKeywords: [] });
}

export function boardFits(job: BoardJob, facts: SiteFacts): boolean {
  if (!facts.profile) return false;
  if (!checkEligibility({ title: job.title, description: job.text }, facts.rules).eligible || keywordProblem(`${job.title}\n${job.text}`, facts.rules)) return false;
  return (scoreByRules({ title: job.title, description: job.text }, { ...facts.profile, skills: new Set(facts.profile.skills) })?.score ?? 0) >= GOOD_FIT;
}

export function boardQuestionsDrawer(doc: Document): HTMLElement | null {
  return shown(doc, '[role="dialog"], [aria-modal="true"], [class*="chatbot"], [class*="apply-modal"]').find((m) => queryControls(m).some(isShown)) ?? null;
}

export function boardSendButton(root: ParentNode): HTMLElement | null {
  const found = shown(root, 'button').filter((b) => /^(submit|save|apply|apply now|submit (answers?|application))$/i.test(norm(b.textContent)) && !(b as HTMLButtonElement).disabled);
  return found.length === 1 ? found[0] : null;
}

export function readBoardProfile(doc: Document): { text: string; skills: string[] } | null {
  const main = shown(doc, 'main, [class*="profile"], #root').at(0);
  const text = (main?.innerText ?? main?.textContent ?? '').split('\n').map(norm).filter((l) => l && !/^edit$|salary|\bctc\b|\blpa\b/i.test(l)).join('\n').slice(0, 60_000);
  if (text.length < 80) return null;
  const skills = shown(doc, '[class*="skill"] span, [class*="chip"], [class*="tag"]').map((e) => norm(e.textContent)).filter((s, i, all) => s && s.length <= 60 && all.indexOf(s) === i);
  return { text, skills: skills.slice(0, 200) };
}

export interface BoardDeps {
  site: BoardSiteId;
  facts: SiteFacts;
  seen: string[];
  sleep: (ms: number) => Promise<void>;
  saw: (key: string) => Promise<unknown>;
  start: (job: { url: string; title: string; company: string; location?: string }) => Promise<string>;
  allowed: () => Promise<boolean>;
  submit: (applicationId: string) => Promise<unknown>;
  report: (applicationId: string, result: SiteResult) => Promise<unknown>;
  answers: (fields: FieldDescriptor[]) => Promise<AnswerResult[]>;
  say: (text: string) => void;
}

export type BoardEnd = 'done' | 'empty' | { wall: 'login_wall' | 'captcha' | 'warning'; reported: boolean };

/** Applies to the current job page if it is one; otherwise opens the first matching job from the list. */
export async function workBoardSite(doc: Document, href: string, d: BoardDeps): Promise<BoardEnd> {
  const cfg = BOARD_CONFIG[d.site];
  const wallNow = () => boardWall(doc);
  let wall = wallNow();
  if (wall) return { wall, reported: false };

  const isJobPage = cfg.jobLinkRe.test(new URL(href).pathname);
  if (!isJobPage) {
    d.say(`Looking for a job that fits on ${SITES[d.site].name}…`);
    const seen = new Set(d.seen);
    const cards = readBoardCards(d.site, doc, href);
    const pick = cards.find((c) => boardWorthOpening(c, d.facts, seen));
    if (!pick) return 'empty';
    await d.saw(pick.url);
    doc.defaultView?.location.assign(pick.url);
    return 'done';
  }

  let job: BoardJob | null = null;
  for (let i = 0; i < 16 && !job; i++) {
    await d.sleep(500);
    wall = wallNow();
    if (wall) return { wall, reported: false };
    job = readBoardJob(doc, href.split(/[?#]/)[0]);
  }
  if (!job || !job.apply || !boardFits(job, d.facts)) {
    await d.saw(href.split(/[?#]/)[0]);
    return 'empty';
  }

  let id: string;
  try {
    id = await d.start({ url: job.url, title: job.title, company: job.company, ...(job.location ? { location: job.location } : {}) });
  } catch {
    return (await d.allowed()) ? 'empty' : 'done';
  }
  d.say(`Applying to ${job.title} at ${job.company}…`);
  await d.submit(id);
  await d.saw(job.url);
  job.apply.click();

  await d.sleep(1000);
  wall = wallNow();
  if (wall) {
    await d.report(id, { outcome: 'stopped', reason: wall });
    return { wall, reported: true };
  }

  const drawer = boardQuestionsDrawer(doc);
  if (drawer) {
    await runAutofill(drawer, { seen: new WeakSet(), url: job.url, fetchAnswers: (_u, fields) => d.answers(fields) });
    const fields = collectFields(drawer);
    const open = fields.filter((t) => t.descriptor.required && !t.elements.some((e) => ((e as HTMLInputElement).type === 'radio' || (e as HTMLInputElement).type === 'checkbox' ? (e as HTMLInputElement).checked : hasValue(e))));
    const sendBtn = open.length ? null : boardSendButton(drawer);
    if (!sendBtn) {
      await d.report(id, { outcome: 'stopped', reason: open.length ? 'question_unanswered' : 'form_changed', questions: open.map((t) => t.descriptor) });
      return 'done';
    }
    sendBtn.click();
    await d.sleep(1500);
  }

  for (let i = 0; i < 10; i++) {
    wall = wallNow();
    if (wall) {
      await d.report(id, { outcome: 'stopped', reason: wall });
      return { wall, reported: true };
    }
    const confirmText = shown(doc, '[role="status"], [role="alert"], .toast, .alert, .notification, [class*="applied"], [class*="status"], [class*="success"], [class*="confirm"]')
      .map((el) => norm(el.textContent))
      .join(' ');
    const strongConfirm = /application sent|successfully applied|you(?:'ve| have) applied/i;
    if (cfg.appliedRe.test(confirmText) || strongConfirm.test(norm(doc.body?.textContent).slice(0, 8000))) {
      await d.report(id, { outcome: 'submitted' });
      return 'done';
    }
    await d.sleep(1000);
  }
  await d.report(id, { outcome: 'stopped', reason: 'unconfirmed' });
  return 'done';
}

declare global {
  interface Window {
    __qwikapplySite?: boolean;
  }
}

export function startBoardSite(site: BoardSiteId) {
  if (window.__qwikapplySite) return;
  window.__qwikapplySite = true;
  const ask = <T>(req: SiteRequest) => send<T>(req);
  const name = SITES[site].name;

  void (async () => {
    let state = boardSignedIn(site, document, location.pathname);
    for (let i = 0; state === null && i < 20; i++) {
      await sleep(500);
      state = boardSignedIn(site, document, location.pathname);
    }
    if (state !== null) await ask({ type: 'siteState', signedIn: state });
    const task = await ask<{ profile: true } | { profile?: undefined; facts: SiteFacts; seen: string[] } | null>({ type: 'siteTask' });
    if (!task) return;
    if (!state) {
      if (state === null) {
        if (boardWall(document) === 'captcha') {
          await ask({ type: 'siteHold', reason: 'captcha' });
          return void (await ask({ type: 'siteEnd', end: 'stopped' }));
        }
        return void (await ask({ type: 'siteEnd', end: 'empty' }));
      }
      return void (await ask({ type: 'siteEnd', end: 'stopped' }));
    }
    if (task.profile) {
      banner(`Reading your ${name} profile for the check. Nothing is changed.`);
      for (let i = 0; i < 20; i++) {
        await sleep(500);
        const wall = boardWall(document);
        if (wall) {
          if (wall !== 'login_wall') await ask({ type: 'siteHold', reason: wall });
          return void (await ask({ type: 'siteEnd', end: 'stopped' }));
        }
        const mine = readBoardProfile(document);
        if (!mine) continue;
        await ask({ type: 'siteProfile', ...mine });
        return void (await ask({ type: 'siteEnd', end: 'done' }));
      }
      return void (await ask({ type: 'siteEnd', end: 'empty' }));
    }
    try {
      const end = await workBoardSite(document, location.href, {
        site,
        ...task,
        sleep,
        say: (text) => banner(`${text}\nClose this tab to stop.`),
        saw: (key) => ask({ type: 'siteSeen', key }),
        start: async (job) => (await ask<{ applicationId: string }>({ type: 'siteStart', ...job })).applicationId,
        allowed: async () => !!(await ask<SiteFacts>({ type: 'siteFacts' })).sites.find((s) => s.site === site)?.allowed,
        submit: (applicationId) => ask({ type: 'siteSubmit', applicationId }),
        report: (applicationId, result) => ask({ type: 'siteResult', applicationId, result }),
        answers: async (fields) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url: location.href.split(/[?#]/)[0], fields })).answers,
      });
      if (typeof end === 'string') {
        if (end === 'done' && !BOARD_CONFIG[site].jobLinkRe.test(location.pathname)) return; // navigating to the picked job
        return void (await ask({ type: 'siteEnd', end }));
      }
      if (end.wall !== 'login_wall' && !end.reported) await ask({ type: 'siteHold', reason: end.wall });
      banner(`${name} asks for something only you can do, so QwikApply stopped here.`);
      await ask({ type: 'siteEnd', end: 'stopped' });
    } catch (e) {
      banner(`QwikApply paused briefly: ${(e as Error).message}`);
      await ask({ type: 'siteEnd', end: 'empty' });
    }
  })().catch(() => undefined);
}
