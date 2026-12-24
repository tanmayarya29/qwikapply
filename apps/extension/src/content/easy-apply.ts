/**
 * Fills a multi-step Easy Apply form on the job page the user has open, after they asked for it in the popup:
 *   open the form -> [fill the step, attach the resume, Next or Review]* -> stop at Submit.
 * It never presses Submit: the user checks the form and does that. It never guesses an answer, never moves past an
 * empty required field, and stops at any login wall, human check or warning. The waits only let the page render.
 * Written against generic dialog patterns (role=dialog, buttons by accessible name). No chrome.* usage, so it runs under jsdom.
 */
import type { FieldDescriptor, FillResult, ResumeFile } from '../shared/types';
import { FetchAnswers, runAutofill } from './autofill';
import { collectFields, extractLabel, fileContextText } from './dom';

export interface FillDeps {
  fetchAnswers: FetchAnswers;
  /** The resume file to attach, or null when the server has none. */
  getResume: () => Promise<ResumeFile | null>;
  url: string;
  sleep?: (ms: number) => Promise<void>;
  /** Time for the form to settle after each step. */
  settleMs?: number;
  maxSteps?: number;
  /** Polling attempts / interval used while waiting for the page to react. */
  polls?: number;
  pollMs?: number;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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

function findButton(root: ParentNode, re: RegExp): HTMLElement | null {
  const all = Array.from(root.querySelectorAll<HTMLElement>('button, a, [role="button"]'));
  return (
    all.find((b) => {
      if (!isVisible(b)) return false;
      if ((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') return false;
      return re.test(norm(b.textContent)) || re.test(norm(b.getAttribute('aria-label')));
    }) ?? null
  );
}

export function findModal(doc: Document): HTMLElement | null {
  const dialogs = Array.from(doc.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"], dialog[open]'));
  return dialogs.find((d) => isVisible(d) && (d.querySelector('input, select, textarea, button') !== null)) ?? null;
}

const EASY_APPLY_RE = /^easy apply\b/i;
const NEXT_RE = /^(next|continue)$|continue to next step/i;
const REVIEW_RE = /^review( your application)?$/i;
const SUBMIT_RE = /^submit( application)?$/i;
const CONFIRMED_RE = /your application was sent|application sent|application submitted|your application has been (sent|submitted)/i;
const CAPTCHA_TEXT_RE = /quick security check|security verification|verify you.?re (a )?human|are you a robot|solve (this|the) puzzle/i;
const WARNING_TEXT_RE = /unusual activity|suspicious activity|automated (activity|tools?|behaviou?r)|account (is|has been) (temporarily )?(restricted|limited|locked|suspended)|reached (the|your) .{0,40}limit|user agreement violation/i;
const LOGIN_URL_RE = /\/(login|authwall|uas\/login)(\/|\?|$)/i;

function modalText(doc: Document): string {
  const parts = [findModal(doc)?.textContent ?? ''];
  doc.querySelectorAll('[role="alert"], [role="status"]').forEach((e) => parts.push(e.textContent ?? ''));
  return norm(parts.join(' '));
}

/** Headings, dialogs and alerts only: a job description may mention a "security verification" of its own. */
function noticeText(doc: Document): string {
  return norm(
    Array.from(doc.querySelectorAll('h1, h2, [role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="alert"], [role="status"]'))
      .filter(isVisible)
      .map((e) => e.textContent)
      .join(' '),
  );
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
  const notice = noticeText(doc);
  if (CAPTCHA_TEXT_RE.test(notice)) return 'captcha';
  if (WARNING_TEXT_RE.test(notice)) return 'warning';
  return null;
}

/** Sets a file on an <input type=file> the way a user pick would (DataTransfer + input/change events). */
export function setFileOnInput(input: HTMLInputElement, file: File): boolean {
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return (input.files?.length ?? 0) === 1;
  } catch {
    return false;
  }
}

export function base64ToFile(r: ResumeFile): File {
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], r.name, { type: r.type });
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

/** Required fields that are still empty right now (a fresh scan: nothing is skipped as "seen"). */
function requiredLeftovers(modal: HTMLElement): FieldDescriptor[] {
  return collectFields(modal)
    .map((t) => t.descriptor)
    .filter((d) => d.required);
}

const clickables = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')).filter(isVisible);

export type JobPage =
  | { kind: 'ready'; label: string }
  | { kind: 'external' }
  | { kind: 'applied' }
  | { kind: 'none' };

/** What the open page offers, without touching it. */
export function readJobPage(doc: Document): JobPage {
  const easy = clickables(doc).find((b) => EASY_APPLY_RE.test(accessibleName(b)));
  if (easy) return { kind: 'ready', label: accessibleName(easy) };
  const modal = findModal(doc);
  if (modal && (findButton(modal, NEXT_RE) || findButton(modal, REVIEW_RE) || findButton(modal, SUBMIT_RE))) return { kind: 'ready', label: '' };
  if (clickables(doc).some((b) => /^apply( now)?$|apply on (the )?company (web)?site/i.test(accessibleName(b)))) return { kind: 'external' };
  if (/you applied|application submitted|applied (\d+|a|an) (second|minute|hour|day|week)/i.test(norm(doc.body?.textContent).slice(0, 6000))) return { kind: 'applied' };
  return { kind: 'none' };
}

export function findSubmit(doc: Document): HTMLElement | null {
  const modal = findModal(doc);
  return modal && findButton(modal, SUBMIT_RE);
}

export async function fillEasyApply(doc: Document, deps: FillDeps): Promise<FillResult> {
  const sleep = deps.sleep ?? realSleep;
  const settle = () => sleep(deps.settleMs ?? 600);
  const polls = deps.polls ?? 40;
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
  for (let step = 0; step < (deps.maxSteps ?? 12); step++) {
    await settle();
    const wall = detectBlocker(doc);
    if (wall) return stop(wall);
    const modal = findModal(doc);
    if (!modal) return stop('closed');

    const unanswered: FieldDescriptor[] = [];

    // File inputs: attach the resume. Any other required file is the user's.
    for (const input of Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="file"]'))) {
      if (uploaded.has(input) || (input.files?.length ?? 0) > 0) continue;
      const label = extractLabel(input);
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
      await settle();
    }

    // Everything else comes from the profile and saved answers.
    const summary = await runAutofill(modal, { seen, fetchAnswers: deps.fetchAnswers, url: deps.url });
    unanswered.push(...(summary.unanswered ?? []));
    if (unanswered.length) return stop('question_unanswered', unanswered);

    if (findButton(modal, SUBMIT_RE)) {
      const left = requiredLeftovers(modal);
      return left.length ? stop('question_unanswered', left) : { outcome: 'ready' };
    }

    const next = findButton(modal, REVIEW_RE) ?? findButton(modal, NEXT_RE);
    if (!next) return stop('form_changed');
    const before = signature(modal);
    next.click();
    const changed = await waitFor(() => {
      const m = findModal(doc);
      return !m || signature(m) !== before;
    });
    if (!changed) {
      const m = findModal(doc);
      const left = m ? requiredLeftovers(m) : [];
      return left.length ? stop('question_unanswered', left) : stop('form_changed');
    }
  }
  return stop('form_changed');
}

/** After the form is filled: resolves once the user has sent it, closed it, or the site stepped in. */
export async function waitForUser(doc: Document, opts: { sleep?: (ms: number) => Promise<void>; maxChecks?: number } = {}): Promise<'submitted' | 'closed' | 'captcha' | 'warning' | 'login_wall' | 'timeout'> {
  const sleep = opts.sleep ?? realSleep;
  let gone = 0;
  for (let i = 0; i < (opts.maxChecks ?? 3600); i++) {
    if (detectConfirmation(doc)) return 'submitted';
    const wall = detectBlocker(doc);
    if (wall) return wall;
    // The form can vanish for a moment before the confirmation shows.
    gone = findModal(doc) ? 0 : gone + 1;
    if (gone >= 5) return 'closed';
    await sleep(1000);
  }
  return 'timeout';
}
