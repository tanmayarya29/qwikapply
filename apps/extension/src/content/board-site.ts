/**
 * Pure helpers and runner for job boards (Naukri, Foundit) in the user's own signed-in browser tab.
 * Follows the exact same contract as instahyre.ts / instahyre-flow.ts: no chrome.* imports in pure helpers,
 * zero job-text sent to the server, claim-before-click submit, 24h hold on captcha/warning.
 *
 * The pages were looked at signed in on 2027-01-02: lists, job pages and how a job already applied to shows. What Naukri
 * asks in its chat after Apply, and what Foundit shows after Quick Apply, was not, so the job's own page decides in the
 * end whether an application went out.
 */
import { checkEligibility } from '../shared/eligibility';
import { keywordProblem } from '../shared/linkedin';
import { roleFit, scoreByRules } from '../shared/rules';
import { SITES, type SiteFacts, type SiteId, type SiteRequest, type SiteResult } from '../shared/sites';
import type { AnswerResult, FieldDescriptor } from '../shared/types';
import { runAutofill } from './autofill';
import { banner } from './banner';
import { applyValue, collectFields, hasValue, queryControls } from './dom';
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
  /** Said on the page that follows an application. */
  appliedRe: RegExp;
  /** On a job's own page: shown once the user applied to it. */
  appliedSel: string;
  /** Where the job's own Apply button is: other jobs on the page have theirs. */
  applySel: string;
  /** Other words on it mean the company's own site. */
  applyText: RegExp;
  company: string;
  location: string;
  years: string;
  description: string;
  /** Lists next to the one the page opens with. */
  tabs: string;
}

const APPLIED_RE = /application sent|successfully applied|you(?:'ve| have) applied|applied successfully/i;

export const BOARD_CONFIG: Record<BoardSiteId, BoardConfig> = {
  naukri: {
    jobLinkRe: /\/job-listings-/i,
    loginPathRe: /^\/nlogin\b|^\/login\b/i,
    signedInSel: 'a[href*="/mnjuser/profile"], a[href*="/mnjuser/recommendedjobs"], .nI-gNb-drawer',
    appliedRe: APPLIED_RE,
    appliedSel: '#already-applied, [class*="already-applied"]',
    applySel: '#apply-button, [class*="apply-button"]',
    applyText: /^apply$/i,
    company: '[class*="jd-header-comp-name"] a, [class*="jd-header-comp-name"]',
    location: '[class*="jhc__location"]',
    years: '[class*="jhc__exp__"]',
    description: '[class*="job-desc-container"]',
    tabs: '.tab-list-item',
  },
  foundit: {
    jobLinkRe: /\/job\/[a-z0-9-]+-\d+/i,
    loginPathRe: /^\/rio\/login\b|^\/login\b/i,
    signedInSel: 'a[href*="/seeker/profile"], a[href*="/seeker/dashboard"]',
    appliedRe: APPLIED_RE,
    appliedSel: '.job-applied-status--header, #applyJobJD .job-applied-status',
    applySel: '#applyJobJD button, [class*="jobMainInfoCard__"] button, button[class*="jobMainInfoCard__"]',
    applyText: /^quick apply$/i,
    company: '#jgPageCompany, [class*="jobMainInfoCard__companyLink"]',
    location: '#jdPageJobLocation',
    years: '#jdPageJobExperience',
    description: '#jobDescription',
    tabs: '',
  },
};

/** Naukri's rating, number of reviews and badge stand in the same place as the company's name. */
const companyOf = (texts: string[]) => texts.map(norm).find((t) => t && !/reviews?\b|^[\d.]+$|^featured staffing/i.test(t)) ?? '';

export interface BoardCard {
  key: string;
  url: string;
  title: string;
  company: string;
  location: string;
  applied: boolean;
  /** Applications to it are taken on another site. */
  elsewhere: boolean;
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
    const company = norm(card?.querySelector('.companyWrapper .subTitle, a[href*="-jobs-career"]')?.textContent) || norm(card?.querySelector('[class*="comp-name"], [class*="companyName"], [class*="company"], a[href*="-jobs-"]')?.textContent) || 'Unknown';
    const location = norm(card?.querySelector('[class*="loc"], [class*="location"]')?.textContent);
    const statusText = Array.from(card?.querySelectorAll('button, [role="status"], [class*="applied"], [class*="status"], [class*="badge"]') ?? [])
      .map((el) => norm(el.textContent))
      .join(' ');
    const applied = /\bapplied\b/i.test(statusText);
    const ways = site === 'foundit' ? shown(a.closest('[class*="job-card__card"]') ?? a, 'button').map((b) => norm(b.textContent)).filter((t) => /\bapply\b/i.test(t)) : [];
    const elsewhere = ways.length > 0 && !ways.some((t) => cfg.applyText.test(t));
    seen.add(cleanUrl);
    return [{ key: `${company} - ${title}`, url: cleanUrl, title, company, location, applied, elsewhere }];
  });
}

export function readBoardJob(site: BoardSiteId, doc: Document, url: string): BoardJob | null {
  const cfg = BOARD_CONFIG[site];
  const title = norm(shown(doc, 'h1').at(0)?.textContent);
  if (!title) return null;
  const company = companyOf(shown(doc, cfg.company).map((e) => e.textContent ?? ''));
  const location = norm(shown(doc, cfg.location).at(0)?.textContent);
  const years = norm(shown(doc, cfg.years).at(0)?.textContent);
  const descEl = shown(doc, cfg.description).at(0);
  const text = norm(descEl?.innerText ?? descEl?.textContent);
  if (!company || text.length < 40) return null;
  const apply = shown(doc, cfg.applySel).find((b) => cfg.applyText.test(norm(b.textContent)) && !(b as HTMLButtonElement).disabled) ?? null;
  return { url, title, company, location, text: `${years ? `Experience: ${years} of experience. ` : ''}${text}`, apply };
}

/** The job's own page says that the user applied to it. */
export const showsApplied = (site: BoardSiteId, doc: Document) => shown(doc, BOARD_CONFIG[site].appliedSel).some((e) => /^applied\b/i.test(norm(e.textContent)));

export function boardWorthOpening(card: BoardCard, facts: SiteFacts, seen: ReadonlySet<string>): boolean {
  if (card.applied || card.elsewhere || seen.has(card.url) || seen.has(card.key)) return false;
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

/** One question of the chat Naukri opens after Apply. It sends the application once all are answered. */
export interface ChatQuestion {
  /** Changes with every new question, also when the same words come twice. */
  id: string;
  field: FieldDescriptor;
  options: { text: string; el: HTMLElement }[];
  box: HTMLElement | null;
}

/** Words the chat says before its first question, while its answer box is already there. */
const GREETING_RE = /thank(s| you) for (showing|your) interest|answer all (of )?the recruiter/i;
/** The profile on the site already has a resume, and that is the one it sends. */
const RESUME_RE = /\b(upload|update|attach)\b.*\b(resume|cv)\b/i;
const LATER_RE = /\b(later|skip|not now)\b/i;

const CHAT_SEL = '[class*="DrawerContentWrapper"], [class*="chatbot_Drawer"]';

export function readChat(doc: Document): ChatQuestion | null {
  const chat = shown(doc, CHAT_SEL).at(0);
  if (!chat) return null;
  const said = shown(chat, '[class*="botMsg"]').map((e) => norm(e.textContent)).filter(Boolean);
  const label = said.at(-1);
  // A closing word, with nothing to answer.
  if (!label || GREETING_RE.test(label) || (/^(thank you|thanks)\b/i.test(label) && !label.includes('?'))) return null;
  const choices = shown(chat, 'input[type="radio"], input[type="checkbox"]') as unknown as HTMLInputElement[];
  // The round button itself may be hidden behind its label.
  const all = choices.length ? choices : Array.from(chat.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]'));
  const labelOf = (i: HTMLInputElement) => (i.id ? Array.from(chat.querySelectorAll('label')).find((l) => l.htmlFor === i.id) : null) ?? i.closest('label');
  let options = all.map((i) => ({ text: norm(labelOf(i)?.textContent) || norm(i.value), el: i as HTMLElement })).filter((o) => o.text);
  if (!options.length) options = shown(chat, '[class*="chipItem"], [class*="chatbot_Chip"]').filter((e) => !e.querySelector('[class*="chipItem"], [class*="chatbot_Chip"]')).map((el) => ({ text: norm(el.textContent), el })).filter((o) => o.text);
  const box = options.length ? null : (shown(chat, '[contenteditable="true"], textarea, input[type="text"], input[type="number"], input:not([type])').at(0) ?? null);
  if (!options.length && !box) return null;
  const fieldType = all.some((i) => i.type === 'checkbox') ? 'checkbox' : options.length ? 'radio' : 'text';
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 200);
  return { id: `${said.length}:${label}`, field: { key, label, fieldType, required: true, ...(options.length ? { options: options.map((o) => o.text) } : {}) }, options, box };
}

/** Puts the answer in and sends it. False when it does not fit the question, and then nothing was sent. */
export async function answerChat(doc: Document, q: ChatQuestion, value: string, pause: () => Promise<void>): Promise<boolean> {
  const same = (x: string, y: string) => norm(x).toLowerCase() === norm(y).toLowerCase();
  if (q.options.length) {
    const whole = q.options.filter((o) => same(o.text, value));
    const parts = value.split(/[,;|]/).map(norm).filter(Boolean);
    const many = q.field.fieldType === 'checkbox' && !whole.length ? parts.map((p) => q.options.find((o) => same(o.text, p))) : [];
    const picks = whole.length ? whole.slice(0, 1) : many.length && many.every(Boolean) ? (many as typeof whole) : [];
    if (!picks.length) return false;
    for (const p of picks) if (!(p.el as HTMLInputElement).checked) p.el.click();
  } else if (q.box?.isContentEditable || q.box?.getAttribute('contenteditable') === 'true') {
    q.box.focus();
    q.box.textContent = value;
    q.box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    q.box.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  } else if (q.box) {
    const target = collectFields(q.box.parentElement ?? doc).find((t) => t.elements.includes(q.box as never));
    if (!target || !(await applyValue(target, value))) return false;
  }
  await pause();
  // A chip is sent by the press on it.
  if (readChat(doc)?.id !== q.id) return true;
  const press = shown(doc, CHAT_SEL).flatMap((c) => shown(c, '[class*="sendMsg"], button')).filter((e) => /^(save|send|submit|next)$/i.test(norm(e.textContent)) && !e.closest('[class*="disabled"], [disabled]')).at(-1);
  if (!press) return false;
  press.click();
  return true;
}

export function readBoardProfile(doc: Document): { text: string; skills: string[] } | null {
  const main = shown(doc, 'main, [class*="profile"], #root').at(0);
  const text = (main?.innerText ?? main?.textContent ?? '').split('\n').map(norm).filter((l) => l && !/^edit$|salary|\bctc\b|\blpa\b/i.test(l)).join('\n').slice(0, 60_000);
  if (text.length < 80) return null;
  const skills = shown(doc, '[class*="skill"] span, [class*="chip"], [class*="tag"]').map((e) => norm(e.textContent)).filter((s, i, all) => s && s.length <= 60 && all.indexOf(s) === i);
  return { text, skills: skills.slice(0, 200) };
}

export interface Earlier {
  applicationId: string;
  url: string;
}

export interface BoardDeps {
  site: BoardSiteId;
  facts: SiteFacts;
  seen: string[];
  /** An application whose Apply was pressed: its job's page says whether it went out. latest: pressed in this run. */
  check?: (Earlier & { latest?: boolean }) | null;
  /** Begun earlier, and nothing went out. */
  retry?: Earlier[];
  sleep: (ms: number) => Promise<void>;
  saw: (key: string) => Promise<unknown>;
  /** Opens another page of the site in this tab, where a new copy of this script goes on. */
  go: (url: string) => Promise<unknown>;
  giveUp: (url: string) => Promise<unknown>;
  start: (job: { url: string; title: string; company: string; location?: string }) => Promise<string>;
  allowed: () => Promise<boolean>;
  submit: (applicationId: string) => Promise<unknown>;
  report: (applicationId: string, result: SiteResult) => Promise<unknown>;
  answers: (fields: FieldDescriptor[]) => Promise<AnswerResult[]>;
  say: (text: string) => void;
}

/** moving: the tab is on its way to another page. */
export type BoardEnd = 'done' | 'empty' | 'moving' | { wall: 'login_wall' | 'captcha' | 'warning'; reported: boolean };

/** Between two pages, so that the tab goes through the jobs at an easy pace. */
const PAUSE_MS = 3000;
const MAX_QUESTIONS = 30;

const checked = (t: { elements: Element[] }) =>
  t.elements.some((e) => (['radio', 'checkbox'].includes((e as HTMLInputElement).type) ? (e as HTMLInputElement).checked : hasValue(e as never)));

/** Settles an earlier application, or applies to the job this page shows, or opens the next job that fits. */
export async function workBoardSite(doc: Document, href: string, d: BoardDeps): Promise<BoardEnd> {
  const cfg = BOARD_CONFIG[d.site];
  const name = SITES[d.site].name;
  const here = href.split(/[?#]/)[0];
  const path = (u: string) => new URL(u).pathname;
  let wall = boardWall(doc);
  const until = async <T>(read: () => T | null | undefined | false, tries: number): Promise<T | null> => {
    for (let i = 0; i < tries; i++) {
      await d.sleep(500);
      wall = boardWall(doc);
      if (wall) return null;
      const got = read();
      if (got) return got;
    }
    return null;
  };
  const move = async (url: string): Promise<BoardEnd> => {
    await d.go(url);
    return 'moving';
  };
  if (wall) return { wall, reported: false };
  const isJobPage = cfg.jobLinkRe.test(path(href));

  if (d.check) {
    d.say(`Checking on ${name} whether an earlier application went out…`);
    // The page that follows an application says so itself.
    if (!isJobPage && d.check.latest && (await until(() => cfg.appliedRe.test(norm(doc.body?.textContent)), 6))) {
      await d.report(d.check.applicationId, { outcome: 'submitted' });
      return 'done';
    }
    if (wall) return { wall, reported: false };
    if (path(d.check.url) !== path(href)) return move(d.check.url);
    // These pages can take several seconds to draw, and may show Apply before they know that the user applied.
    await until(() => showsApplied(d.site, doc) || readBoardJob(d.site, doc, here)?.apply, 40);
    const applied = !wall && (showsApplied(d.site, doc) || !!(await until(() => showsApplied(d.site, doc), 6)));
    if (wall) return { wall, reported: false };
    const open = !applied && !!readBoardJob(d.site, doc, here)?.apply;
    // Taken down, or not as expected: then nobody can tell.
    if (!applied && !open) await d.giveUp(d.check.url);
    if (applied || open) await d.report(d.check.applicationId, applied ? { outcome: 'submitted' } : { outcome: 'stopped', reason: 'not_sent' });
    else if (d.check.latest) await d.report(d.check.applicationId, { outcome: 'stopped', reason: 'unconfirmed' });
    if (d.check.latest) return 'done';
    await d.sleep(PAUSE_MS);
    return move(SITES[d.site].start);
  }

  if (!isJobPage) {
    d.say(`Looking for a job that fits on ${name}…`);
    const seen = new Set(d.seen);
    const read = () => readBoardCards(d.site, doc, href);
    const pickFrom = (cards: BoardCard[]) => cards.find((c) => boardWorthOpening(c, d.facts, seen));
    let cards = (await until(() => read().length > 0 && read(), 20)) ?? [];
    let pick = pickFrom(cards);
    for (const tab of cfg.tabs && !pick ? shown(doc, cfg.tabs).slice(1) : []) {
      if (wall) break;
      const before = cards.map((c) => c.url).join();
      tab.click();
      cards = (await until(() => read().length > 0 && read().map((c) => c.url).join() !== before && read(), 12)) ?? cards;
      pick = pickFrom(cards);
      if (pick) break;
    }
    if (wall) return { wall, reported: false };
    const next = pick?.url ?? d.retry?.[0]?.url;
    if (!next) return 'empty';
    await d.sleep(PAUSE_MS);
    if (pick) await d.saw(pick.url);
    return move(next);
  }

  const earlier = d.retry?.find((r) => path(r.url) === path(href));
  const job = await until(() => showsApplied(d.site, doc) || readBoardJob(d.site, doc, here), 40);
  if (wall) return { wall, reported: false };
  const pass = async (): Promise<BoardEnd> => {
    await d.saw(here);
    if (earlier) await d.giveUp(earlier.url);
    await d.sleep(PAUSE_MS);
    return move(SITES[d.site].start);
  };
  if (job === true) {
    if (earlier) await d.report(earlier.applicationId, { outcome: 'submitted' });
    return pass();
  }
  if (!job || !job.apply || !boardFits(job, d.facts)) return pass();

  let id: string;
  try {
    id = await d.start({ url: job.url, title: job.title, company: job.company, ...(job.location ? { location: job.location } : {}) });
  } catch {
    return (await d.allowed()) ? pass() : 'done';
  }
  d.say(`Applying to ${job.title} at ${job.company}…`);
  await d.submit(id);
  await d.saw(job.url);
  job.apply.click();

  let answered = '';
  let count = 0;
  let form: HTMLElement | null = null;
  for (let quiet = 0; quiet < 40; quiet++) {
    await d.sleep(500);
    wall = boardWall(doc);
    if (wall) {
      await d.report(id, { outcome: 'stopped', reason: wall });
      return { wall, reported: true };
    }
    const notices = shown(doc, '[role="status"], [role="alert"], .toast, .alert, .notification, [class*="success"], [class*="confirm"]').map((el) => norm(el.textContent)).join(' ');
    if (showsApplied(d.site, doc) || cfg.appliedRe.test(notices)) {
      await d.report(id, { outcome: 'submitted' });
      return 'done';
    }

    const chat = readChat(doc);
    if (chat) {
      if (chat.id === answered) continue;
      // It may still be writing: the same question twice in a row is the one to answer.
      await d.sleep(700);
      const q = readChat(doc);
      if (!q || q.id !== chat.id) continue;
      const later = RESUME_RE.test(q.field.label) ? q.options.find((o) => LATER_RE.test(o.text))?.text : undefined;
      const a = ++count > MAX_QUESTIONS || later ? undefined : (await d.answers([q.field])).find((x) => x.key === q.field.key);
      const value = count > MAX_QUESTIONS ? undefined : (later ?? (a?.userOnly ? undefined : a?.value));
      if (!value || !(await answerChat(doc, q, value, () => d.sleep(500)))) {
        // Nothing was sent: Naukri waits for every answer first.
        await d.report(id, { outcome: 'stopped', reason: 'question_unanswered', questions: [q.field] });
        return 'done';
      }
      answered = q.id;
      quiet = 0;
      continue;
    }

    const drawer: HTMLElement | null = form ? null : boardQuestionsDrawer(doc);
    if (!drawer || drawer.matches(CHAT_SEL) || drawer.querySelector(CHAT_SEL)) continue;
    form = drawer;
    await runAutofill(drawer, { seen: new WeakSet(), url: job.url, fetchAnswers: (_u, fields) => d.answers(fields) });
    const open = collectFields(drawer).filter((t) => t.descriptor.required && !checked(t));
    const sendBtn = open.length ? null : boardSendButton(drawer);
    if (!sendBtn) {
      await d.report(id, { outcome: 'stopped', reason: open.length ? 'question_unanswered' : 'form_changed', questions: open.map((t) => t.descriptor) });
      return 'done';
    }
    sendBtn.click();
    quiet = 0;
  }
  // No word on this page: the job's own page, opened afresh, tells.
  return move(job.url);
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
    const task = await ask<{ profile: true } | { profile?: undefined; facts: SiteFacts; seen: string[]; check?: BoardDeps['check']; retry?: Earlier[] } | null>({ type: 'siteTask' });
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
        go: async (url) => location.assign((await ask<{ url: string }>({ type: 'siteGoing', url })).url),
        giveUp: (url) => ask({ type: 'siteGiveUp', url }),
        start: async (job) => (await ask<{ applicationId: string }>({ type: 'siteStart', ...job })).applicationId,
        allowed: async () => !!(await ask<SiteFacts>({ type: 'siteFacts' })).sites.find((s) => s.site === site)?.allowed,
        submit: (applicationId) => ask({ type: 'siteSubmit', applicationId }),
        report: (applicationId, result) => ask({ type: 'siteResult', applicationId, result }),
        answers: async (fields) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url: location.href.split(/[?#]/)[0], fields })).answers,
      });
      if (end === 'moving') return;
      if (typeof end === 'string') return void (await ask({ type: 'siteEnd', end }));
      if (end.wall !== 'login_wall' && !end.reported) await ask({ type: 'siteHold', reason: end.wall });
      banner(`${name} asks for something only you can do, so QwikApply stopped here.`);
      await ask({ type: 'siteEnd', end: 'stopped' });
    } catch (e) {
      banner(`QwikApply paused briefly: ${(e as Error).message}`);
      await ask({ type: 'siteEnd', end: 'empty' });
    }
  })().catch(() => undefined);
}
