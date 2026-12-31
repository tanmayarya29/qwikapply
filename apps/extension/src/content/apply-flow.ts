/**
 * Filling and sending the application on the page the user has open:
 *   understand the page -> attach the resume, fill what the profile answers -> show it all -> the user sends it,
 *   or tells QwikApply to press the site's Submit button for this one application, where the site allows that.
 * Sign-ins, human checks, terms, signatures, and visa, legal or demographic questions are always the user's.
 * No chrome.* usage: the messages to the server come in as `api`, so it runs under jsdom.
 */
import type { AnswerResult, FieldDescriptor, PageOutcome, PageStarted, ResumeFile, SavedAnswer } from '../shared/types';
import { FieldItem, RunOptions, runAutofill, watchForNewFields } from './autofill';
import { FieldTarget, Root, collectFields, fileContextText, highlight, queryControls } from './dom';
import { currentValue, embeddedForm, findApplicationForm, findObstacle, findSend, findUserForm, hasNextStep, humanCheckOpen, isRefused, isSent, openQuestions, readJob } from './page';
import type { PanelItem, PanelView } from './panel';
import { AccountApi, createAccountFlow } from './account-flow';
import { createWorkdayAccountFlow, isWorkdayHost } from './workday-account';
import { base64ToFile, setFileOnInput } from './resume-file';

export interface FlowApi {
  start: (job: { url: string; title?: string; company?: string }) => Promise<PageStarted>;
  answers: (url: string, fields: FieldDescriptor[]) => Promise<AnswerResult[]>;
  resume: (applicationId: string) => Promise<ResumeFile | null>;
  /** Takes the one allowed attempt; rejects when it may not be sent. */
  claimSubmit: (applicationId: string, url: string) => Promise<unknown>;
  report: (applicationId: string, outcome: PageOutcome, pageUrl: string) => Promise<unknown>;
  /** Keeps answers the user typed, when they ask for it. */
  saveAnswers: (answers: SavedAnswer[]) => Promise<{ saved: number }>;
}

export interface FlowOptions {
  doc: Document;
  api: FlowApi;
  render: (view: PanelView) => void;
  /** Saved logins and new accounts. Without it, sign-in pages are left to the user. */
  accounts?: AccountApi;
  openTab?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** How many seconds to watch for the site's reply after Submit was pressed. */
  replySeconds?: number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const show = (t: FieldTarget) => () => {
  const el = t.elements[0];
  (el.offsetParent ? el : (el.closest('label') ?? el.parentElement ?? el)).scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.focus({ preventScroll: true });
};
/** Answers written for one company would be wrong on the next form. */
export const FOR_THIS_JOB = /\bwhy\b|cover letter|interested in|interests? you|about (us|our)\b/i;
const labelOf = (t: FieldTarget) => t.descriptor.label || 'Unnamed field';

export function createFlow(o: FlowOptions) {
  const { doc, api } = o;
  const sleep = o.sleep ?? realSleep;
  const url = () => doc.defaultView!.location.href;
  const seen = new WeakSet<Element>();
  const attached = new WeakSet<Element>();
  let items: FieldItem[] = [];
  let started: PageStarted | null = null;
  let lastUrl = '';
  let problem = '';
  let phase: 'idle' | 'filling' | 'review' | 'sending' | 'over' = 'idle';
  let stopWatch: (() => void) | null = null;
  const kept = new WeakMap<Element, string>();

  const say = (status: string, extra: Partial<PanelView> = {}) => o.render({ status, groups: [], actions: [], ...extra });
  const root = (): Root => findApplicationForm(doc) ?? doc;
  const again = { label: 'Fill again', run: () => void fill() };

  const opts: RunOptions = {
    seen,
    get url() { return url(); },
    fetchAnswers: (u, fields) => api.answers(u, fields),
    onItem: (i) => items.push(i),
  };

  const accounts =
    o.accounts &&
    (isWorkdayHost(url())
      ? createWorkdayAccountFlow({
          doc,
          api: o.accounts,
          render: o.render,
          sleep,
          done: () => void fill(),
        })
      : createAccountFlow({
          doc,
          api: o.accounts,
          render: o.render,
          sleep,
          done: () => void fill(),
          fillRest: async (form) => {
            // Boxes on a sign-up form are terms and mailing lists: the user's to tick.
            const fetchAnswers: RunOptions['fetchAnswers'] = (u, fields) => api.answers(u, fields.filter((f) => f.fieldType !== 'checkbox'));
            await runAutofill(form.root, { ...opts, fetchAnswers, onItem: undefined });
          },
        }));

  async function attachResume(form: Root) {
    for (const el of queryControls(form)) {
      const input = el as HTMLInputElement;
      if (input.type !== 'file' || input.disabled || attached.has(input) || input.files?.length) continue;
      const label = `${input.getAttribute('aria-label') ?? ''} ${input.getAttribute('data-testid') ?? ''} ${input.labels?.[0]?.textContent ?? ''} ${input.name} ${input.id}`;
      const about = /resume|\bcv\b|cover/i.test(label) ? label : fileContextText(input, '');
      if (!/resume|\bcv\b/i.test(about) || /cover.?letter/i.test(label)) continue;
      const file = await api.resume(started!.applicationId).catch(() => null);
      if (!file) return;
      attached.add(input);
      const [target] = collectFields(form).filter((t) => t.elements[0] === input);
      if (!setFileOnInput(input, base64ToFile(file)) || !target) continue;
      seen.add(input);
      highlight(target, 'filled');
      items.push({ target: { ...target, descriptor: { ...target.descriptor, label: target.descriptor.label || 'Resume' } }, state: 'filled' });
      await sleep(1500); // some sites read the resume and fill fields themselves
      return; // one resume per form
    }
  }

  /** What the user answered here that we could not, and that would fit another form. */
  function newAnswers() {
    const company = (readJob(doc).company ?? '').toLowerCase();
    return items
      .filter((i) => i.state === 'needs' && i.target.descriptor.label && !['checkbox', 'file'].includes(i.target.descriptor.fieldType))
      .filter((i) => !FOR_THIS_JOB.test(i.target.descriptor.label) && !(company && i.target.descriptor.label.toLowerCase().includes(company)))
      .map((i) => ({ el: i.target.elements[0], key: i.target.descriptor.key, question: i.target.descriptor.label, answer: currentValue(i.target) }))
      .filter((a) => a.answer && a.answer.length <= 2000 && kept.get(a.el) !== a.answer);
  }

  async function keep() {
    const fresh = newAnswers();
    try {
      await api.saveAnswers(fresh.map(({ key, question, answer }) => ({ key, question, answer })));
      fresh.forEach((a) => kept.set(a.el, a.answer));
      problem = '';
    } catch (e) {
      problem = (e as Error).message;
    }
    if (phase === 'review') o.render(view());
  }

  /** Everything the user needs to see before sending, read from the page as it is now. */
  function view(): PanelView {
    const form = root();
    items = items.filter((i) => i.target.elements[0].isConnected);
    const open = openQuestions(form);
    const isOpen = (t: FieldTarget) => open.some((x) => x.elements[0] === t.elements[0]);
    const known = new Map(items.map((i) => [i.target.elements[0], i.state]));
    const row = (t: FieldTarget): PanelItem => ({ label: labelOf(t), value: currentValue(t) || undefined, show: show(t) });

    const yours = open.filter((t) => known.get(t.elements[0]) === 'yours');
    const optional = items.filter((i) => i.state === 'yours' && !i.target.descriptor.required && !currentValue(i.target)).map((i) => i.target);
    const needs = open.filter((t) => known.get(t.elements[0]) !== 'yours');
    const done = items.filter((i) => !isOpen(i.target) && currentValue(i.target)).map((i) => i.target);

    const check = humanCheckOpen(doc);
    const send = findSend(form);
    const next = !send && hasNextStep(form);
    const ready = !open.length && !check;
    const status = open.length
      ? `${open.length} ${open.length === 1 ? 'question needs' : 'questions need'} your answer.`
      : check
        ? 'This site has a human check. Please do it yourself.'
        : next
          ? 'This step is filled. Check it and press the site’s button for the next step. I’ll fill that one too.'
          : 'The form is filled. Check every answer before it goes out.';
    const fresh = newAnswers().length;
    const canSend = !!started?.maySubmit && !!send && !next;
    return {
      status: problem ? `${problem} ${open.length ? status : ''}`.trim() : status,
      groups: [
        { title: 'Needs your answer', tone: 'ask', items: needs.map(row) },
        { title: 'Only you can answer these', tone: 'ask', items: [...yours, ...optional].map((t) => ({ ...row(t), value: t.descriptor.required ? undefined : 'Optional' })) },
        { title: 'Filled', items: done.map(row) },
      ],
      note: canSend
        ? 'QwikApply presses the site’s Submit button once, for this application only.'
        : (started?.fillOnlyReason ?? (next ? undefined : 'Press the site’s own Submit button to send it.')),
      actions: [...(canSend ? [{ label: 'Submit for me', run: () => void submit(), primary: true, disabled: !ready }] : []), ...(fresh ? [{ label: fresh === 1 ? 'Save my answer for next time' : `Save my ${fresh} answers for next time`, run: () => void keep() }] : []), again],
    };
  }

  async function finish(outcome: PageOutcome) {
    await api.report(started!.applicationId, outcome, url()).catch(() => undefined);
    if (outcome === 'not_sent') {
      problem = 'The site did not accept the form. Fix the marked fields, then send it again.';
      phase = 'review';
      return;
    }
    phase = 'over';
    stopWatch?.();
    say(
      outcome === 'submitted'
        ? 'Sent, and recorded in QwikApply.'
        : 'Submit was pressed, but the site showed no confirmation. Check your email or the company’s site before trying again.',
    );
  }

  /** Keeps the panel true to the page, and notices when the user sends the form themselves. */
  async function watch() {
    while (phase === 'review' || phase === 'sending') {
      if (phase === 'review') {
        if (isSent(doc)) return finish('submitted');
        o.render(view());
      }
      await sleep(1000);
    }
  }

  async function submit() {
    if (phase !== 'review' || !started) return;
    const form = root();
    const send = findSend(form);
    // The page may have changed since the panel was drawn.
    if (!send || openQuestions(form).length || humanCheckOpen(doc)) return o.render(view());
    if (form instanceof (doc.defaultView as any).HTMLFormElement && !(form as unknown as HTMLFormElement).noValidate && !(form as unknown as HTMLFormElement).reportValidity()) {
      problem = 'The site marks a field that needs fixing.';
      return o.render(view());
    }
    phase = 'sending';
    problem = '';
    say('Sending…');
    try {
      await api.claimSubmit(started.applicationId, url());
    } catch (e) {
      problem = (e as Error).message;
      phase = 'review';
      return o.render(view());
    }
    send.click(); // once, and never again without the user
    let asked = false;
    for (let i = 0, left = o.replySeconds ?? 30; left > 0; i++) {
      await sleep(1000);
      if (isSent(doc)) return finish('submitted');
      if (humanCheckOpen(doc)) {
        if (!asked) say('The site asks for a human check. Please do it yourself and finish on the page.');
        asked = true;
        if (i > 600) break;
        continue; // the user is busy with it
      }
      if (i >= 2 && isRefused(form)) return finish('not_sent');
      left--;
    }
    return finish('unconfirmed');
  }

  /** Signed in by hand, for example with Google: go on without another press. */
  let waiting = false;
  async function afterSignIn() {
    if (waiting) return;
    waiting = true;
    let left = 300;
    while (left-- > 0 && phase === 'idle' && findObstacle(doc) === 'login') await sleep(2000);
    waiting = false;
    if (left > 0 && phase === 'idle') await fill();
  }

  async function fill() {
    if (phase === 'filling' || phase === 'sending' || phase === 'over') return;
    const obstacle = findObstacle(doc);
    if (accounts?.isAccountPage() && (obstacle === 'login' || !findApplicationForm(doc))) return accounts.run();
    if (obstacle === 'login') {
      say('Sign in or create the account on this page yourself. QwikApply then carries on.', { actions: [again] });
      return void afterSignIn();
    }
    let form = findApplicationForm(doc) ?? (started && collectFields(doc).length ? doc : null);
    if (!form) {
      const framed = embeddedForm(doc);
      if (framed && o.openTab) {
        return say('The form on this page belongs to a hiring site. Open it in its own tab, then fill it there.', { actions: [{ label: 'Open the form', primary: true, run: () => o.openTab!(framed) }] });
      }
      form = findUserForm(doc);
      if (!form && !o.sleep) {
        await sleep(400);
        form = findApplicationForm(doc) ?? findUserForm(doc);
      }
      if (!form) {
        return say('There is no application form here yet. Press Apply on the page, then fill again.', { actions: [again] });
      }
    }
    const curUrl = url();
    if (started && lastUrl && lastUrl !== curUrl) {
      started = null;
      items = [];
    }
    lastUrl = curUrl;
    const before = phase;
    phase = 'filling';
    problem = '';
    say('Filling the form…');
    try {
      started ??= await api.start({ url: url(), ...readJob(doc) });
      await attachResume(form);
      await runAutofill(root(), opts);
      stopWatch ??= watchForNewFields(doc, root, opts);
      phase = 'review';
      if (before !== 'review') void watch();
      else o.render(view());
    } catch (e) {
      phase = before;
      say((e as Error).message, { actions: [again] });
      if (before === 'review') problem = (e as Error).message;
    }
  }

  /** The page changed while signing in or creating an account: carry on from there. */
  const resumeAccount = () => void accounts?.run(true);

  return { fill, resumeAccount };
}
