/**
 * Fills a multi-step Easy Apply form on the job page the user has open, after they asked for it in the popup:
 *   open the form -> [fill the step, attach the resume, Next or Review]* -> stop at Submit.
 * Filling never presses Submit: the user does, or pressSubmit() for a user who turned that on. It never guesses an answer, never moves past an
 * empty required field, and stops at any login wall, human check or warning. The waits only let the page render.
 * Written against generic dialog patterns (role=dialog, buttons by accessible name). No chrome.* usage, so it runs under jsdom.
 */
import { looks, wait } from '../shared/wait';
import type { FieldDescriptor, FillResult, ResumeFile } from '../shared/types';
import { FetchAnswers, FieldItem, runAutofill } from './autofill';
import { collectFields, extractLabel, fileContextText, fillText } from './dom';
import { base64ToFile, setFileOnInput } from './resume-file';

export interface FillDeps {
  fetchAnswers: FetchAnswers;
  /** The resume file to attach, or null when the server has none. */
  getResume: () => Promise<ResumeFile | null>;
  url: string;
  /** Told about every field that matters to the user. */
  onItem?: (item: FieldItem) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Time for the form to settle after each step. */
  settleMs?: number;
  maxSteps?: number;
  /** Polling attempts / interval used while waiting for the page to react. */
  polls?: number;
  pollMs?: number;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const realSleep = wait;
/** Gentle randomized delay (0.8x-1.45x) so UI steps settle naturally instead of firing at fixed intervals. */
const jitter = (ms: number) => Math.round(ms * (0.8 + Math.random() * 0.65));

function isVisible(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).hidden) return false;
    const cs = view?.getComputedStyle(n);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
  }
  return true;
}

const accessibleName = (el: Element) => norm(el.getAttribute('aria-label')) || norm(el.textContent);

function findButton(root: ParentNode, re: RegExp, evenDisabled = false): HTMLElement | null {
  const all = Array.from(root.querySelectorAll<HTMLElement>('button, a, [role="button"]'));
  return (
    all.find((b) => {
      if (!isVisible(b)) return false;
      if (!evenDisabled && ((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true')) return false;
      return re.test(norm(b.textContent)) || re.test(norm(b.getAttribute('aria-label')));
    }) ?? null
  );
}

export function findModal(doc: Document): HTMLElement | null {
  const dialogs = Array.from(doc.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"], dialog[open], .artdeco-modal.jobs-easy-apply-modal, .artdeco-modal'));
  return dialogs.find((d) => {
    if (!isVisible(d) || d.querySelector('input, select, textarea, button') === null) return false;
    if (d.classList.contains('artdeco-modal') && !d.hasAttribute('role') && !d.hasAttribute('aria-modal') && !d.classList.contains('jobs-easy-apply-modal')) {
      return /\b(apply|application)\b/i.test(norm(d.querySelector('h1, h2, h3')?.textContent));
    }
    return true;
  }) ?? null;
}

const EASY_APPLY_RE = /^easy apply\b/i;
const NEXT_RE = /^(next|continue)$|continue to next step/i;
const REVIEW_RE = /^review( your application)?$/i;
const SUBMIT_RE = /^submit( application)?$/i;
const CONFIRMED_RE = /your application was sent|application sent|application submitted|your application has been (sent|submitted)/i;
const CAPTCHA_TEXT_RE = /quick security check|security verification|verify you.?re (a )?human|are you a robot|solve (this|the) puzzle/i;
const ACTIVITY_TEXT_RE = /unusual activity|suspicious activity|automated (activity|tools?|behaviou?r)/i;
/** "You have reached the limit of 3 responses" is a form saying how many schools or jobs it takes, not a warning. */
const ACCOUNT_TEXT_RE = /account (is|has been) (temporarily )?(restricted|limited|locked|suspended)|reached (the|your) (?!limit of \d+ (responses?|entries|answers|files|characters)).{0,40}limit|user agreement violation/i;
const FORM_HEADING_RE = /^apply to\b/i;
const LOGIN_URL_RE = /\/(login|authwall|uas\/login)(\/|\?|$)/i;

function modalText(doc: Document): string {
  const parts = [findModal(doc)?.textContent ?? ''];
  doc.querySelectorAll('[role="alert"], [role="status"]').forEach((e) => parts.push(e.textContent ?? ''));
  return norm(parts.join(' '));
}

/** The application form itself: it holds the user's own words and the employer's questions, which can mention anything. */
const isApplicationForm = (e: Element) =>
  Array.from(e.querySelectorAll('h1, h2, h3')).some((h) => FORM_HEADING_RE.test(norm(h.textContent))) && hasWayOn(e as HTMLElement);

/**
 * Headings, dialogs and alerts only: a job description may mention a "security verification" of its own.
 * `form` is the rest of the application form's text, where only a word about the account or a limit counts.
 */
function noticeText(doc: Document): { notice: string; form: string } {
  const all = Array.from(doc.querySelectorAll('h1, h2, [role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="alert"], [role="status"]')).filter(isVisible);
  const text = (list: Element[]) => norm(list.map((e) => e.textContent).join(' '));
  return { notice: text(all.filter((e) => !isApplicationForm(e))), form: text(all.filter(isApplicationForm)) };
}

export function detectConfirmation(doc: Document): boolean {
  return CONFIRMED_RE.test(modalText(doc));
}

/** A login wall, a human check or a warning from the site: always stops the run. Checks are never solved. */
export function detectBlocker(doc: Document): 'login_wall' | 'captcha' | 'warning' | null {
  const href = doc.defaultView?.location?.href ?? '';
  if (/\/checkpoint(\/|\?|$)/i.test(href)) return 'captcha';
  if (LOGIN_URL_RE.test(href)) return 'login_wall';
  const pw = Array.from(doc.querySelectorAll('input[type="password"]')).some(isVisible);
  if (pw) return 'login_wall';
  const frames = Array.from(doc.querySelectorAll('iframe')).some(
    (f) => /captcha|arkoselabs|funcaptcha|challenge/i.test(f.getAttribute('src') ?? '') && isVisible(f),
  );
  if (frames) return 'captcha';
  const { notice, form } = noticeText(doc);
  if (CAPTCHA_TEXT_RE.test(notice)) return 'captcha';
  if (ACTIVITY_TEXT_RE.test(notice) || ACCOUNT_TEXT_RE.test(notice) || ACCOUNT_TEXT_RE.test(form)) return 'warning';
  return null;
}

function signature(modal: HTMLElement): string {
  const heads = Array.from(modal.querySelectorAll('h1, h2, h3, [role="progressbar"]'))
    .map((h) => `${norm(h.textContent)}:${h.getAttribute('aria-valuenow') ?? ''}`)
    .join('|');
  const controls = Array.from(modal.querySelectorAll('input, select, textarea'))
    .map((c) => (c as HTMLInputElement).id || (c as HTMLInputElement).name || c.tagName)
    .join(',');
  return `${heads}#${controls}`;
}

/** The step is there once it has a way on: the form opens empty and draws its fields a moment later. */
const hasWayOn = (modal: HTMLElement) => [SUBMIT_RE, REVIEW_RE, NEXT_RE].some((re) => findButton(modal, re, true));

const REFUSED_TEXT_RE = /\binvalid\b|\bnot valid\b|\bmust be\b|^(?:please )?enter a (?:valid|whole|decimal|number)/i;

/** Fields the site itself marks as wrong, such as words where it wants a number. Some only say so in the note below. */
function refusedFields(modal: HTMLElement): HTMLElement[] {
  return Array.from(modal.querySelectorAll<HTMLElement>('input, select, textarea, [aria-invalid="true"]')).filter((el) => {
    if (el.getAttribute('aria-invalid') === 'true') return true;
    const notes = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    return notes.some((id) => REFUSED_TEXT_RE.test(norm(el.ownerDocument.getElementById(id)?.textContent)));
  });
}

function refused(modal: HTMLElement): FieldDescriptor[] {
  return refusedFields(modal).map((el) => {
    const label = extractLabel(el);
    return { key: el.id || label, label, fieldType: 'text', required: true };
  });
}

/** "30 days" where the site takes only a number becomes "30". True when something was changed. */
function dropUnits(modal: HTMLElement): boolean {
  let changed = false;
  for (const el of refusedFields(modal)) {
    if (el.tagName !== 'INPUT' || el.dataset.qwikapply !== 'filled') continue; // what the user typed stays
    const number = /^(?:[A-Z]{3}\s*)?(\d[\d,]*(?:\.\d+)?)\s*(?:[A-Z]{3}|days?|years?|months?)?$/i.exec((el as HTMLInputElement).value.trim())?.[1].replace(/,/g, '');
    if (!number || number === (el as HTMLInputElement).value) continue;
    fillText(el as HTMLInputElement, number);
    changed = true;
  }
  return changed;
}

/** The saved resume that is picked on this step, by file name. */
function pickedResume(modal: HTMLElement): string | null {
  const radio = Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')).find((r) => /\.(pdf|docx?)$/i.test(norm(r.getAttribute('aria-label'))));
  return radio ? norm(radio.getAttribute('aria-label')) : null;
}

/** Required fields that are still empty right now (a fresh scan: nothing is skipped as "seen"). */
function requiredLeftovers(modal: HTMLElement): FieldDescriptor[] {
  return collectFields(modal)
    .map((t) => t.descriptor)
    .filter((d) => d.required);
}

const clickables = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')).filter(isVisible);

export type JobPage =
  | { kind: 'ready'; label: string }
  /** href: the page's Apply link, when it is a link. */
  | { kind: 'external'; href: string | null }
  | { kind: 'applied' }
  | { kind: 'none' };

/** What the open page offers, without touching it. */
export function readJobPage(doc: Document): JobPage {
  const easy = clickables(doc).find((b) => EASY_APPLY_RE.test(accessibleName(b)));
  if (easy) return { kind: 'ready', label: accessibleName(easy) };
  const modal = findModal(doc);
  if (modal && (findButton(modal, NEXT_RE) || findButton(modal, REVIEW_RE) || findButton(modal, SUBMIT_RE))) return { kind: 'ready', label: '' };
  const apply = clickables(doc).find((b) => /^apply( now)?$|^apply (?:to .+ )?on (?:the )?company (?:web)?site$/i.test(accessibleName(b)));
  if (apply) return { kind: 'external', href: (apply as HTMLAnchorElement).href || null };
  if (/you applied|application submitted|applied (\d+|a|an) (second|minute|hour|day|week)/i.test(norm(doc.body?.textContent).slice(0, 6000))) return { kind: 'applied' };
  return { kind: 'none' };
}

export function findSubmit(doc: Document): HTMLElement | null {
  const modal = findModal(doc);
  return modal && findButton(modal, SUBMIT_RE);
}

export async function fillEasyApply(doc: Document, deps: FillDeps): Promise<FillResult> {
  const sleep = deps.sleep ?? realSleep;
  const settle = () => sleep(deps.settleMs !== undefined ? deps.settleMs : jitter(650));
  const polls = deps.polls ?? looks(40);
  const pollMs = deps.pollMs ?? 250;

  async function waitFor<T>(fn: () => T | null | false | undefined): Promise<T | null> {
    for (let i = 0; i < polls; i++) {
      const v = fn();
      if (v) return v;
      await sleep(pollMs);
    }
    return fn() || null;
  }
  const stop = (reason: Extract<FillResult, { outcome: 'stopped' }>['reason'], questions: FieldDescriptor[] = []): FillResult => ({ outcome: 'stopped', reason, questions });

  const blocked = detectBlocker(doc);
  if (blocked) return stop(blocked);

  if (!findModal(doc)) {
    const easy = clickables(doc).find((b) => EASY_APPLY_RE.test(accessibleName(b)));
    if (!easy) return stop('form_changed');
    easy.click();
    if (!(await waitFor(() => findModal(doc)))) return stop(detectBlocker(doc) ?? 'form_changed');
  }

  const uploaded = new WeakSet<Element>();
  const seen = new WeakSet<Element>();
  let resumeName: string | undefined;
  for (let step = 0; step < (deps.maxSteps ?? 12); step++) {
    await settle();
    let before = '';
    await waitFor(() => {
      const m = findModal(doc);
      if (!m || detectBlocker(doc)) return true;
      const last = before;
      before = signature(m);
      return hasWayOn(m) && before === last;
    });
    const wall = detectBlocker(doc);
    if (wall) return stop(wall);
    const modal = findModal(doc);
    if (!modal) return stop('closed');
    resumeName = pickedResume(modal) ?? resumeName;

    const unanswered: FieldDescriptor[] = [];

    // File inputs: attach the resume. Any other required file is the user's.
    for (const input of Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="file"]'))) {
      if (uploaded.has(input) || (input.files?.length ?? 0) > 0) continue;
      const label = extractLabel(input);
      if (resumeName && !input.required) continue; // a saved one is picked: do not add another copy each time
      if (!/resume|\bcv\b/i.test(fileContextText(input, label))) {
        if (input.required || input.getAttribute('aria-required') === 'true') {
          unanswered.push({ key: input.id || input.name || 'file', label: label || 'File upload', fieldType: 'file', required: true });
        }
        continue;
      }
      const resume = await deps.getResume().catch(() => null);
      if (!resume) return stop('resume_unavailable');
      if (!setFileOnInput(input, base64ToFile(resume))) return stop('resume_upload_failed');
      uploaded.add(input);
      resumeName = resume.name;
      await settle();
    }

    // Everything else comes from the profile and saved answers.
    const summary = await runAutofill(modal, { seen, fetchAnswers: deps.fetchAnswers, url: deps.url, onItem: deps.onItem });
    unanswered.push(...(summary.unanswered ?? []));
    if (unanswered.length) return stop('question_unanswered', unanswered);

    if (findButton(modal, SUBMIT_RE)) {
      const left = requiredLeftovers(modal);
      return left.length ? stop('question_unanswered', left) : { outcome: 'ready', ...(resumeName ? { resume: resumeName } : {}) };
    }

    const next = findButton(modal, REVIEW_RE) ?? findButton(modal, NEXT_RE);
    if (!next) return stop('form_changed');
    before = signature(modal);
    const press = () => {
      const now = findModal(doc) ?? modal;
      const marked = refusedFields(now).length > 0; // left over from an earlier try: says nothing about this one
      (findButton(now, REVIEW_RE) ?? findButton(now, NEXT_RE) ?? next).click();
      return waitFor(() => {
        const m = findModal(doc);
        return !m || signature(m) !== before || (!marked && refusedFields(m).length > 0);
      });
    };
    const moved = () => {
      const m = findModal(doc);
      return !m || signature(m) !== before;
    };
    await press();
    const stuck = moved() ? null : findModal(doc);
    if (stuck && dropUnits(stuck)) {
      await settle();
      await press();
    }
    const changed = moved();
    if (!changed) {
      const m = findModal(doc);
      const left = m ? [...requiredLeftovers(m), ...refused(m)] : [];
      return left.length ? stop('question_unanswered', left) : stop('form_changed');
    }
  }
  return stop('form_changed');
}

/** LinkedIn thanks the user in a dialog that covers the page: closed when they move on to the next job. */
export async function closeSentNotice(doc: Document, sleep: (ms: number) => Promise<void> = realSleep): Promise<void> {
  const modal = findModal(doc);
  if (!modal || !detectConfirmation(doc)) return;
  findButton(modal, /^(done|dismiss|close|not now)$/i)?.click();
  for (let i = 0; i < looks(10) && findModal(doc); i++) await sleep(200);
}

const SAVE_PROMPT_RE = /save this application|discard (?:this )?application|application will be discarded/i;

/** Finds LinkedIn's stacked "Save this application?" Discard button across all visible dialogs (topmost first). */
function findDiscardButton(doc: Document): HTMLElement | null {
  const dialogs = Array.from(
    doc.querySelectorAll<HTMLElement>('[role="alertdialog"], [role="dialog"], [aria-modal="true"], dialog[open], .artdeco-modal'),
  )
    .filter(isVisible)
    .reverse();
  for (const d of dialogs) {
    if (!SAVE_PROMPT_RE.test(norm(d.textContent))) continue;
    const btn = findButton(d, /^discard(?:\s+application)?$/i);
    if (btn) return btn;
  }
  return null;
}

/**
 * Dismisses an open Easy Apply dialog (or its sent notice) so auto-apply can move to the next job.
 * If LinkedIn stacks "Save this application?" on top of the form, clicks Discard. Never touches a blocker/captcha/warning dialog.
 */
export async function closeEasyApplyModal(doc: Document, sleep: (ms: number) => Promise<void> = realSleep): Promise<boolean> {
  if (detectBlocker(doc)) return false;
  if (detectConfirmation(doc)) {
    await closeSentNotice(doc, sleep);
    return !findModal(doc);
  }
  const alreadyPrompted = findDiscardButton(doc);
  if (alreadyPrompted) {
    alreadyPrompted.click();
    for (let j = 0; j < looks(10) && (findModal(doc) || findDiscardButton(doc)); j++) await sleep(200);
    return !findModal(doc) && !findDiscardButton(doc);
  }
  const modal = findModal(doc);
  if (!modal) return true;
  const dismiss = findButton(modal, /^(dismiss|close|cancel)$/i);
  if (!dismiss) return false;
  dismiss.click();
  for (let i = 0; i < looks(10); i++) {
    await sleep(200);
    const discard = findDiscardButton(doc);
    if (discard) {
      discard.click();
      for (let j = 0; j < looks(10) && (findModal(doc) || findDiscardButton(doc)); j++) await sleep(200);
      return !findModal(doc) && !findDiscardButton(doc);
    }
    if (!findModal(doc)) return true;
  }
  return !findModal(doc) && !findDiscardButton(doc);
}

/**
 * Presses Submit, for a user who allowed it. Waits briefly for the button to appear/enable, scrolls it into view,
 * and marks 'submitted' when LinkedIn shows confirmation or closes the modal cleanly for 5+ checks.
 */
export async function pressSubmit(doc: Document, opts: { sleep?: (ms: number) => Promise<void>; maxChecks?: number } = {}): Promise<'submitted' | 'unconfirmed' | 'captcha' | 'warning' | 'login_wall'> {
  const sleep = opts.sleep ?? realSleep;
  let btn = findSubmit(doc);
  for (let i = 0; !btn && i < looks(20); i++) {
    const wall = detectBlocker(doc);
    if (wall) return wall;
    await sleep(500);
    btn = findSubmit(doc);
  }
  if (!btn) return 'unconfirmed';
  btn.scrollIntoView?.({ block: 'center' });
  await sleep(opts.sleep ? 0 : jitter(500));
  const liveBtn = findSubmit(doc) ?? btn;
  liveBtn.click();
  let gone = 0;
  for (let i = 0; i < (opts.maxChecks ?? Math.max(45, looks(12))); i++) {
    await sleep(1000);
    if (detectConfirmation(doc) || (!findModal(doc) && readJobPage(doc).kind === 'applied')) return 'submitted';
    const wall = detectBlocker(doc);
    if (wall) return wall;
    gone = findModal(doc) ? 0 : gone + 1;
    if (gone >= 5) return 'submitted';
  }
  return 'unconfirmed';
}

/** After the form is filled: resolves once the user has sent it, closed it, or the site stepped in. */
export async function waitForUser(doc: Document, opts: { sleep?: (ms: number) => Promise<void>; maxChecks?: number } = {}): Promise<'submitted' | 'closed' | 'captcha' | 'warning' | 'login_wall' | 'timeout'> {
  const sleep = opts.sleep ?? realSleep;
  let gone = 0;
  let pressed = false;
  const onClick = (e: Event) => {
    const b = e.isTrusted && e.target instanceof Element ? e.target.closest('button') : null;
    if (b && SUBMIT_RE.test(accessibleName(b))) pressed = true;
  };
  doc.addEventListener('click', onClick, true);
  try {
    for (let i = 0; i < (opts.maxChecks ?? 3600); i++) {
      if (detectConfirmation(doc)) return 'submitted';
      const wall = detectBlocker(doc);
      if (wall) return wall;
      // The form can vanish for a moment before the confirmation shows.
      gone = findModal(doc) ? 0 : gone + 1;
      // Submit pressed and the form gone: sent, whatever words the site thanks them with.
      if (gone >= 5) return pressed ? 'submitted' : 'closed';
      await sleep(1000);
    }
    return 'timeout';
  } finally {
    doc.removeEventListener('click', onClick, true);
  }
}
