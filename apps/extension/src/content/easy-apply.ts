/**
 * Easy Apply step machine. Drives a multi-step "apply" modal in the user's OWN logged-in tab:
 *   click Easy Apply -> [autofill step -> upload resume -> Next/Review]* -> Submit -> confirmation.
 * It is deliberately conservative: it never guesses an answer, never submits with a required field empty,
 * never touches captchas, and hands off (needs_input / external / failed) on anything unexpected.
 * Written against generic dialog patterns (role=dialog, buttons by accessible name); needs a live check against
 * the real site by the owner. No chrome.* usage here so it runs under jsdom.
 */
import type { EasyApplyResult, FieldDescriptor, ResumeFile } from '../shared/types';
import { FetchAnswers, runAutofill } from './autofill';
import { collectFields, extractLabel, fileContextText } from './dom';
import { checkEligibility, type EligibilityLimits } from '../shared/eligibility';
import { readJobDescription } from './job-text';

export interface EasyApplyDeps {
  fetchAnswers: FetchAnswers;
  /** The resume file to attach, or null when the server has none. */
  getResume: () => Promise<ResumeFile | null>;
  /** Records the submit attempt on the server. Must resolve true before the Submit click; false/throw = do not submit. */
  beforeSubmit: () => Promise<boolean>;
  /** The server said this task may be auto-submitted. */
  mayAutoSubmit: boolean;
  url: string;
  sleep?: (ms: number) => Promise<void>;
  /** Human-like pause (random 1-3 s) before an action. */
  pace?: () => Promise<void>;
  maxSteps?: number;
  /**
   * The user's limits (from Settings on the web). When set, the job description on the already-open job page is read
   * before anything is filled and the run ends as `skipped` if the job is not open to the user.
   */
  eligibility?: EligibilityLimits & { title?: string };
  /** Reads the job description from the page. Overridable in tests. */
  readDescription?: (doc: Document) => string;
  /** Polling attempts / interval used while waiting for the page to react. */
  polls?: number;
  pollMs?: number;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const randomPace = (min = 1000, max = 3000) => realSleep(min + Math.random() * (max - min));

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
const LOGIN_URL_RE = /\/(login|authwall|uas\/login|checkpoint)(\/|\?|$)/i;

function modalText(doc: Document): string {
  const parts = [findModal(doc)?.textContent ?? ''];
  doc.querySelectorAll('[role="alert"], [role="status"]').forEach((e) => parts.push(e.textContent ?? ''));
  return norm(parts.join(' '));
}

export function detectConfirmation(doc: Document): boolean {
  return CONFIRMED_RE.test(modalText(doc));
}

/** A login wall or a human-verification challenge: always a hand-off, never solved. */
export function detectBlocker(doc: Document): 'login_wall' | 'captcha' | null {
  const href = doc.defaultView?.location?.href ?? '';
  if (LOGIN_URL_RE.test(href)) return 'login_wall';
  const pw = Array.from(doc.querySelectorAll('input[type="password"]')).some(isVisible);
  if (pw) return 'login_wall';
  const frames = Array.from(doc.querySelectorAll('iframe')).some(
    (f) => /captcha|arkoselabs|funcaptcha|challenge/i.test(f.getAttribute('src') ?? '') && isVisible(f),
  );
  if (frames) return 'captcha';
  if (CAPTCHA_TEXT_RE.test(norm(doc.body?.textContent).slice(0, 4000))) return 'captcha';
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

export async function runEasyApply(doc: Document, deps: EasyApplyDeps): Promise<EasyApplyResult> {
  const sleep = deps.sleep ?? realSleep;
  const pace = deps.pace ?? (() => randomPace());
  const polls = deps.polls ?? 40;
  const pollMs = deps.pollMs ?? 250;
  const maxSteps = deps.maxSteps ?? 12;

  async function waitFor<T>(fn: () => T | null | false | undefined, tries = polls): Promise<T | null> {
    for (let i = 0; i < tries; i++) {
      const v = fn();
      if (v) return v;
      await sleep(pollMs);
    }
    return fn() || null;
  }

  const handoff = (reason: string, questions: FieldDescriptor[] = []): EasyApplyResult => ({ outcome: 'needs_input', reason, questions });

  const blocked = detectBlocker(doc);
  if (blocked) return handoff(blocked);

  // 0. Eligibility: the description is already on the open job page. Fail-open: nothing readable means go on.
  if (deps.eligibility && (deps.eligibility.maxYearsRequired != null || deps.eligibility.graduationYears?.length)) {
    try {
      const description = (deps.readDescription ?? readJobDescription)(doc);
      const verdict = checkEligibility({ title: deps.eligibility.title, description }, deps.eligibility);
      if (!verdict.eligible) return { outcome: 'skipped', reason: verdict.reason ?? 'not eligible' };
    } catch {
      /* eligible */
    }
  }

  // 1. Open the modal.
  let modal = findModal(doc);
  if (!modal) {
    const easy = Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')).find(
      (b) => isVisible(b) && EASY_APPLY_RE.test(accessibleName(b)),
    );
    if (!easy) {
      const external = Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')).find(
        (b) => isVisible(b) && /^apply( now)?$|apply on (the )?company (web)?site/i.test(norm(b.getAttribute('aria-label')) || norm(b.textContent)),
      );
      if (external) {
        const href = (external as HTMLAnchorElement).href || external.getAttribute('data-href') || null;
        return { outcome: 'external', url: href };
      }
      if (/you applied|application submitted|applied (\d+|a|an) (second|minute|hour|day|week)/i.test(norm(doc.body?.textContent).slice(0, 6000))) {
        return { outcome: 'submitted', alreadyApplied: true };
      }
      return { outcome: 'failed', reason: 'no_apply_button' };
    }
    await pace();
    easy.click();
    modal = await waitFor(() => findModal(doc));
    if (!modal) return detectBlocker(doc) ? handoff(detectBlocker(doc)!) : { outcome: 'failed', reason: 'modal_not_opened' };
  }

  // 2. Step loop.
  const uploaded = new WeakSet<Element>();
  const seen = new WeakSet<Element>();
  for (let step = 0; step < maxSteps; step++) {
    await pace();
    const wall = detectBlocker(doc);
    if (wall) return handoff(wall);
    if (detectConfirmation(doc)) return { outcome: 'submitted' };
    modal = findModal(doc);
    if (!modal) return { outcome: 'failed', reason: 'modal_closed' };

    const unanswered: FieldDescriptor[] = [];

    // 2a. File inputs: attach the resume; anything else required is the user's.
    const fileInputs = Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="file"]')).filter(
      (i) => !uploaded.has(i) && (i.files?.length ?? 0) === 0,
    );
    for (const input of fileInputs) {
      const label = extractLabel(input);
      const resumeish = /resume|\bcv\b/i.test(fileContextText(input, label));
      if (!resumeish) {
        if (input.required || input.getAttribute('aria-required') === 'true') {
          unanswered.push({ key: input.id || input.name || 'file', label: label || 'File upload', fieldType: 'file', required: true });
        }
        continue;
      }
      const resume = await deps.getResume().catch(() => null);
      if (!resume) return handoff('resume_unavailable');
      if (!setFileOnInput(input, base64ToFile(resume))) return handoff('resume_upload_failed');
      uploaded.add(input);
      await sleep(pollMs);
    }

    // 2b. Autofill everything else from the profile / Q&A bank (comboboxes, radios, selects included).
    const summary = await runAutofill(modal, { seen, fetchAnswers: deps.fetchAnswers, url: deps.url });
    unanswered.push(...(summary.unanswered ?? []));
    if (unanswered.length) return handoff('question_unanswered', unanswered);

    // 2c. Final step.
    const submit = findButton(modal, SUBMIT_RE);
    if (submit) {
      const left = requiredLeftovers(modal);
      if (left.length) return handoff('question_unanswered', left);
      if (!deps.mayAutoSubmit) return handoff('submit_not_allowed');
      let allowed = false;
      try {
        allowed = await deps.beforeSubmit();
      } catch {
        allowed = false;
      }
      if (!allowed) return handoff('submit_refused');
      await pace();
      submit.click();
      const done = await waitFor(() => detectConfirmation(doc) || detectBlocker(doc));
      if (detectConfirmation(doc)) return { outcome: 'submitted' };
      const after = done ? detectBlocker(doc) : null;
      if (after) return handoff(after);
      // Clicked but never confirmed: the server turns this into submit_unconfirmed (never a retry).
      return { outcome: 'failed', reason: 'no_confirmation' };
    }

    // 2d. Next / Review.
    const next = findButton(modal, REVIEW_RE) ?? findButton(modal, NEXT_RE);
    if (!next) return { outcome: 'failed', reason: 'no_next_button' };
    const before = signature(modal);
    await pace();
    next.click();
    const changed = await waitFor(() => {
      if (detectConfirmation(doc)) return true;
      const m = findModal(doc);
      return !m || signature(m) !== before;
    });
    if (!changed) {
      const m = findModal(doc);
      const left = m ? requiredLeftovers(m) : [];
      return left.length ? handoff('question_unanswered', left) : handoff('no_progress');
    }
  }
  return handoff('max_steps');
}
