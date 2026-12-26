/**
 * Instahyre's pages, as the signed-in user sees them: the list of jobs, one job's details with its Apply button, and what
 * shows afterwards. Reads only what is on the page. No chrome.* usage, so it runs under jsdom.
 */
import { checkEligibility } from '../shared/eligibility';
import { keywordProblem } from '../shared/linkedin';
import { roleFit, scoreByRules } from '../shared/rules';
import type { SiteFacts } from '../shared/sites';
import { queryControls } from './dom';
import { detectBlocker } from './easy-apply';
import { GOOD_FIT } from './job-verdict';
import { humanCheckOpen, isShown } from './page';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const shown = <T extends Element>(root: ParentNode, sel: string) => Array.from(root.querySelectorAll<T & HTMLElement>(sel)).filter(isShown);

export interface Card {
  /** "Company - Title", as the list shows it. */
  key: string;
  company: string;
  title: string;
  /** Opens the job. Missing on jobs already applied to. */
  open: HTMLElement | null;
  applied: boolean;
}

export function readCards(doc: Document): Card[] {
  return shown(doc, '#employer-profile-opportunity').flatMap((el) => {
    const key = norm(el.querySelector('.company-name')?.textContent);
    const cut = key.indexOf(' - ');
    if (cut < 1) return [];
    const open = Array.from(el.querySelectorAll<HTMLElement>('button')).find((b) => /^view job/i.test(norm(b.textContent))) ?? null;
    return [{ key, company: key.slice(0, cut), title: key.slice(cut + 3), open, applied: !open && /\bapplied\b/i.test(norm(el.querySelector('.action-links')?.textContent)) }];
  });
}

export const findTab = (doc: Document, name: RegExp) => shown(doc, '.tab').find((t) => name.test(norm(t.textContent))) ?? null;
/** The searches the user saved there. */
export const savedSearches = (doc: Document) =>
  shown(doc, '.search-info .search-btn a').filter((a) => /^search$/i.test(norm(a.textContent))).map((el) => ({ name: norm(el.closest('.search-info')?.textContent), el }));
export const nextPage = (doc: Document) => shown(doc, '.pagination *').find((e) => !e.children.length && /^next\b/i.test(norm(e.textContent)) && !e.closest('.disabled')) ?? null;

export interface OpenJob {
  title: string;
  company: string;
  location: string;
  text: string;
  /** Missing where the job takes applications on another site. */
  apply: HTMLElement | null;
}

export function readOpenJob(doc: Document): OpenJob | null {
  const modal = shown(doc, '.application-modal-wrap').find((m) => m.querySelector('#job-description'));
  const title = norm(modal?.querySelector('.profile-info h1')?.textContent);
  const company = norm(modal?.querySelector('.profile-info .company-name')?.textContent);
  const body = modal?.querySelector<HTMLElement>('#job-description');
  const text = norm(body?.innerText ?? body?.textContent);
  if (!modal || !title || !company || text.length < 40) return null;
  const years = norm(modal.querySelector('.job-locations .experience')?.textContent);
  const apply = shown(modal, '.bar-actions .apply button').find((b) => /^apply$/i.test(norm(b.textContent)) && !(b as HTMLButtonElement).disabled) ?? null;
  return { title, company, location: norm(modal.querySelector('.job-locations .location-span')?.textContent), text: `${years ? `Experience: ${years} of experience. ` : ''}${text}`, apply };
}

export const closeJob = (doc: Document) => shown(doc, '.application-modal-close').at(-1)?.click();

/** The site's own questions, asked after Apply is pressed. */
export const questionsWindow = (doc: Document) => shown(doc, '.instascreen-apply-modal .application-modal-wrap, .instascreen-apply-modal .app-modal, .instascreen-apply-modal').find((m) => queryControls(m).some(isShown)) ?? null;
export function sendAnswers(root: ParentNode): HTMLElement | null {
  const found = shown(root, 'button').filter((b) => /^(submit|apply|apply now|submit (answers?|application)|submit (and|&) apply)$/i.test(norm(b.textContent)) && !(b as HTMLButtonElement).disabled);
  return found.length === 1 ? found[0] : null;
}

const company = (s: string) => norm(s).toLowerCase();

/** Worth opening, going by its line in the list. Jobs the site recommends are opened whatever they are called. */
export function worthOpening(card: Card, facts: SiteFacts, skip: { seen: ReadonlySet<string>; companies: ReadonlySet<string> }, recommended: boolean): boolean {
  if (!card.open || skip.seen.has(card.key) || skip.companies.has(company(card.company))) return false;
  if (!recommended && facts.profile?.roles.length && roleFit(card.title, facts.profile.roles) < 1) return false;
  return checkEligibility({ title: card.title, description: '' }, facts.rules).eligible && !keywordProblem(card.key, { ...facts.rules, includeKeywords: [] });
}

/** Companies in what the user applied to last on the site itself. */
export const appliedCompanies = (cards: Card[]) => new Set(cards.filter((c) => c.applied).map((c) => company(c.company)));

export function fits(job: OpenJob, facts: SiteFacts): boolean {
  if (!facts.profile) return false;
  if (!checkEligibility({ title: job.title, description: job.text }, facts.rules).eligible || keywordProblem(`${job.title}\n${job.text}`, facts.rules)) return false;
  return (scoreByRules({ title: job.title, description: job.text }, { ...facts.profile, skills: new Set(facts.profile.skills) })?.score ?? 0) >= GOOD_FIT;
}

const LOCKED_RE = /too many requests|your account (is|has been) (temporarily )?(blocked|suspended|restricted|disabled|deactivated|locked)|unusual (activity|traffic)|access denied|sorry, you have been blocked/i;

/** A sign-in page, a human check or a warning: always ends the run. Checks are never solved. */
export function siteWall(doc: Document): 'login_wall' | 'captcha' | 'warning' | null {
  if (humanCheckOpen(doc)) return 'captcha';
  const wall = detectBlocker(doc);
  if (wall) return wall;
  // Only the page's own notices: a job may mention any of these words.
  const outside = shown(doc, 'h1, h2, h3, .toast, .alert, .notification, .modal-title').filter((e) => !e.closest('.application-modal-wrap, #employer-profile-opportunity'));
  return LOCKED_RE.test([doc.title, ...outside.map((e) => e.textContent)].join(' ')) ? 'warning' : null;
}

export function signedIn(doc: Document, path: string): boolean | null {
  if (/^\/login\b/.test(path)) return false;
  if (doc.querySelector('a[href*="/candidate/inbox"], a[href*="/candidate/settings"]')) return true;
  return doc.querySelector('a[href*="/login"]') ? false : null;
}

/** The parts of the user's own profile page that recruiters judge. Pay, diversity details and contact data are left out. */
const PROFILE_PARTS = ['job-preferences', 'skills', 'current_company_designation', 'education', 'candidate-social'];
export function readOwnProfile(doc: Document): { text: string; skills: string[] } | null {
  const parts = PROFILE_PARTS.flatMap((id) => shown(doc, `#${id}`).slice(0, 1));
  const text = parts.map((p) => (p.innerText ?? p.textContent ?? '').split('\n').map(norm).filter((l) => l && !/^edit$|salary|\bctc\b|\blpa\b/i.test(l)).join('\n')).filter(Boolean).join('\n\n').slice(0, 60_000);
  if (parts.length < 2 || text.length < 80) return null;
  const skills = shown(doc, '#skills p > span').map((e) => norm(e.textContent)).filter((s, i, all) => s && s.length <= 60 && all.indexOf(s) === i);
  return { text, skills: skills.slice(0, 200) };
}
