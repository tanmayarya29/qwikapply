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
  const fromBlocks = shown(doc, '#employer-profile-opportunity').flatMap((el) => {
    const key = norm(el.querySelector('.company-name')?.textContent);
    const cut = key.indexOf(' - ');
    if (cut < 1) return [];
    const open =
      shown(el, '.btn-interested').find((b) => /view job/i.test(norm(b.textContent))) ??
      shown(el, 'button, a').find((b) => /^view job/i.test(norm(b.textContent))) ??
      null;
    const statusText = Array.from(el.querySelectorAll('.action-links, .status, .applied')).map((s) => norm(s.textContent)).join(' ');
    return [{ key, company: key.slice(0, cut), title: key.slice(cut + 3), open, applied: !open && /\bapplied\b/i.test(statusText) }];
  });
  if (fromBlocks.length) return fromBlocks;
  // Fallback when Instahyre renders cards without #employer-profile-opportunity wrapper.
  return shown(doc, '.btn-interested')
    .filter((b) => /view job/i.test(norm(b.textContent)))
    .flatMap((open) => {
      let box: Element | null = open.closest('.opportunity-block, .job-card, .row, li, article') ?? open.parentElement?.parentElement ?? null;
      if (box && box.querySelectorAll('.btn-interested').length > 1) box = open.parentElement?.parentElement ?? null;
      if (!box || box.querySelectorAll('.btn-interested').length > 1) return [];
      const key = norm(box.querySelector('.company-name, h2, h3')?.textContent);
      const cut = key.indexOf(' - ');
      const company = cut >= 1 ? key.slice(0, cut) : norm(box.querySelector('.company-name')?.textContent);
      const title = cut >= 1 ? key.slice(cut + 3) : norm(box.querySelector('.job-title, h1, h2, h3')?.textContent);
      return company && title ? [{ key: key || `${company} - ${title}`, company, title, open, applied: false }] : [];
    });
}

export const findTab = (doc: Document, name: RegExp) => shown(doc, '.tab').find((t) => name.test(norm(t.textContent))) ?? null;
/** The searches the user saved there. */
export const savedSearches = (doc: Document) =>
  shown(doc, '.search-info .search-btn a').filter((a) => /^search$/i.test(norm(a.textContent))).map((el) => ({ name: norm(el.closest('.search-info')?.textContent), el }));
export function nextPage(doc: Document): HTMLElement | null {
  const item = shown(doc, '.pagination li').find((li) => /\bnext\b/i.test(norm(li.textContent)) && !li.classList.contains('disabled'));
  if (item) return (item.querySelector<HTMLElement>('a') ?? item);
  return shown(doc, '.pagination *').find((e) => !e.children.length && /^next\b/i.test(norm(e.textContent)) && !e.closest('.disabled')) ?? null;
}

export interface OpenJob {
  title: string;
  company: string;
  location: string;
  text: string;
  /** Missing where the job takes applications on another site. */
  apply: HTMLElement | null;
}

const APPLY_TEXT_RE = /\bapply\b/i;
const BAD_APPLY_RE = /company site|external|another site|employer|website|filter|changes|\bapplied\b|withdraw|save|share|\blater\b|don['’]?t|how to|\bwhy\b|linkedin|naukri|indeed|\bvia\b/i;
const APPLIED_NOTICE_RE = /successfully applied|application (?:sent|submitted|received)|you(?:'ve| have) applied|\balready applied\b/i;

export function findApplyButton(root: ParentNode): HTMLElement | null {
  const isOk = (b: HTMLElement) => {
    const t = norm(b.textContent);
    if (!t || t.length > 40) return false;
    if ((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true' || b.classList.contains('disabled')) return false;
    return APPLY_TEXT_RE.test(t) && !BAD_APPLY_RE.test(t);
  };
  return (
    shown(root, '.btn-primary.new-btn').find(isOk) ??
    shown(root, '.bar-actions .apply button, .bar-actions .apply a, .bar-actions .apply [role="button"]').find(isOk) ??
    shown(root, 'button, a, [role="button"]').find(
      (b) =>
        !(b as HTMLButtonElement).disabled &&
        b.getAttribute('aria-disabled') !== 'true' &&
        !b.classList.contains('disabled') &&
        /^apply( now)?(\s*»)?$/i.test(norm(b.textContent)) &&
        !BAD_APPLY_RE.test(norm(b.textContent)),
    ) ??
    null
  );
}

const APPLIED_NOTICE_SEL = '.toast, .alert, .notification, [role="status"], [role="alert"], .application-modal-wrap .modal-title, .application-modal-wrap .modal-body > p, .modal.in .modal-title, .modal.in > p, .modal.in .modal-body > p, .modal.show .modal-title, .modal.show > p, .modal.show .modal-body > p, .application-modal-wrap h1, .application-modal-wrap h2, .application-modal-wrap h3';

/** Snapshot of currently visible applied-like notice texts, taken before clicking Apply to avoid stale matches. */
export function appliedNoticeTexts(doc: Document): Set<string> {
  const out = new Set<string>();
  for (const el of shown(doc, APPLIED_NOTICE_SEL)) {
    if (el.closest('#job-description')) continue;
    const t = norm(el.textContent);
    if (t && APPLIED_NOTICE_RE.test(t)) out.add(t);
  }
  return out;
}

/** True when the open modal or a new page toast/alert confirms the application went through. */
export function modalShowsApplied(doc: Document, priorNotices?: ReadonlySet<string>): boolean {
  const notices = shown(doc, APPLIED_NOTICE_SEL).filter((el) => !el.closest('#job-description'));
  if (notices.some((el) => {
    const t = norm(el.textContent);
    return t && APPLIED_NOTICE_RE.test(t) && (!priorNotices || !priorNotices.has(t));
  })) return true;
  const actionBtns = shown(doc, '.application-modal-wrap .btn-primary.new-btn, .application-modal-wrap .bar-actions .apply, .modal.in .btn-primary.new-btn, .modal.show .btn-primary.new-btn');
  return actionBtns.some((b) => /^applied\b/i.test(norm(b.textContent)));
}

export function readOpenJob(doc: Document, fallback?: { title?: string; company?: string }): OpenJob | null {
  const modalSel = '.modal.in, .modal.show, .modal-dialog, .modal-content, .application-modal-wrap, [role="dialog"], [aria-modal="true"]';
  const modal =
    // Prefer a modal container holding BOTH the job description and the Apply button (handles footers outside .application-modal-wrap).
    shown(doc, modalSel).filter((m) => m.querySelector('#job-description') && findApplyButton(m)).at(-1) ??
    shown(doc, '.application-modal-wrap').filter((m) => m.querySelector('#job-description') || findApplyButton(m)).at(-1) ??
    shown(doc, '.modal.in, .modal.show, .modal-dialog, .modal-content, [role="dialog"], [aria-modal="true"]').filter((m) => !!findApplyButton(m)).at(-1) ??
    null;
  if (!modal) return null;
  const title = norm(modal.querySelector('.profile-info h1, h1')?.textContent) || fallback?.title || '';
  const company = norm(modal.querySelector('.profile-info .company-name, .company-name')?.textContent) || fallback?.company || '';
  const body = modal.querySelector<HTMLElement>('#job-description');
  const text = norm(body?.innerText ?? body?.textContent);
  const apply = findApplyButton(modal);
  // Allow an open modal with a visible Apply button even when the description container is short or rendered with a different selector.
  if (!title || !company || (text.length < 40 && !apply)) return null;
  const years = norm(modal.querySelector('.job-locations .experience')?.textContent);
  return { title, company, location: norm(modal.querySelector('.job-locations .location-span')?.textContent), text: `${years ? `Experience: ${years} of experience. ` : ''}${text}`, apply };
}

const CLOSE_POPUP_RE = /^(close|×|cancel|dismiss|got it|ok|no thanks|skip)$/i;
const POPUP_CONTAINERS = '.modal.in, .modal.show, .modal-dialog, .modal-content, .application-modal-wrap, [role="dialog"], [aria-modal="true"], .bootbox, .sweet-alert, .popup, #popup';

/** Closes active job modals and any extra Instahyre popups/dialogs without clicking page filters or Apply/Submit/Next. */
export function closePopups(doc: Document): boolean {
  const modalClose = shown(doc, '.application-modal-close').at(-1);
  if (modalClose) {
    modalClose.click();
    return true;
  }
  const containers = shown(doc, POPUP_CONTAINERS).reverse();
  for (const box of containers) {
    const extra = shown(box, 'button, a, [role="button"]').find((el) => {
      const label = norm(el.textContent) || norm(el.getAttribute('aria-label')) || norm(el.getAttribute('title'));
      if (label.length > 24) return false;
      if (label && /apply|submit|view job|next|search/i.test(label)) return false;
      if (el.classList.contains('close')) return true;
      return !!label && CLOSE_POPUP_RE.test(label);
    });
    if (extra) {
      extra.click();
      return true;
    }
  }
  return false;
}

export const closeJob = (doc: Document) => void closePopups(doc);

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
