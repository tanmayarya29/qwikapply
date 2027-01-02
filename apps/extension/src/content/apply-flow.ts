/**
 * Filling and sending the application on the page the user has open:
 *   understand the page -> attach the resume, fill what the profile answers -> show it all -> the user sends it,
 *   or tells QwikApply to press the site's Submit button for this one application, where the site allows that.
 * Sign-ins, human checks, terms, signatures, and visa, legal or demographic questions are always the user's.
 * No chrome.* usage: the messages to the server come in as `api`, so it runs under jsdom.
 */
import { wait } from '../shared/wait';
import type { AnswerResult, CheckSeen, FieldDescriptor, PageOutcome, PageStarted, ResumeFile, SavedAnswer } from '../shared/types';
import { FieldItem, RunOptions, runAutofill, watchForNewFields } from './autofill';
import { FieldTarget, Root, collectFields, fileContextText, highlight, queryControls } from './dom';
import { currentValue, embeddedForm, findApplicationForm, findObstacle, findSend, findUserForm, hasNextStep, isRefused, isSent, openHumanCheck, openQuestions, readJob } from './page';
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
  /** Notes that a human check showed or went away, so its performance can be measured. */
  check?: (applicationId: string, check: CheckSeen) => Promise<unknown>;
  /** Keeps answers the user typed, when they ask for it. */
  saveAnswers: (answers: SavedAnswer[]) => Promise<{ saved: number }>;
}

export interface FlowOptions {
  doc: Document;
  api: FlowApi;
  render: (view: PanelView) => void;
  /** Saved logins and new accounts. Without it, sign-in pages are left to the user. */
  accounts?: AccountApi;
  /**
   * One of the user's waiting checks: they started a run through them, so a form that is complete goes out without
   * another press, and the next one follows. The check itself stays theirs.
   */
  round?: { applicationId: string; left: number; skip: () => Promise<unknown>; stop: () => Promise<unknown> };
  openTab?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** How many seconds to watch for the site's reply after Submit was pressed. */
  replySeconds?: number;
}

const realSleep = wait;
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

  /** In a round: set once a question was open or Submit was pressed. From then on the user presses it. */
  let usersTurn = false;
  let steady = 0;
  const ROUND_STEADY = 3;

  let clock: { vendor: CheckSeen['vendor']; at: number } | null = null;
  const noteCheck = (vendor: CheckSeen['vendor'], state: CheckSeen['state'], at: number) => {
    if (started) void api.check?.(started.applicationId, { vendor, state, seconds: Math.round((Date.now() - at) / 1000) }).catch(() => undefined);
  };
  function endCheck(state: 'closed' | 'left') {
    if (clock) noteCheck(clock.vendor, state, clock.at);
    clock = null;
  }
  /** Whether a human check is open. The first sight is noted at once: answering it can load another page. */
  function checkOpen(): boolean {
    const vendor = openHumanCheck(doc);
    if (!vendor) endCheck('closed');
    else if (!clock) {
      clock = { vendor, at: Date.now() };
      noteCheck(vendor, 'shown', clock.at);
    }
    return !!vendor;
  }

  /** Leaves this form. Only offered while it can't have been sent. */
  async function skip() {
    const pressed = phase === 'sending';
    if (phase === 'over') return;
    phase = 'over';
    stopWatch?.();
    endCheck('left');
    say('Opening the next one…');
    if (pressed && started) await api.report(started.applicationId, 'not_sent', url()).catch(() => undefined);
    await o.round!.skip();
  }
  async function stopRound() {
    const r = o.round!;
    o.round = undefined;
    usersTurn = true;
    await r.stop().catch(() => undefined);
    if (phase === 'review') o.render(view());
  }
  const roundActions = () => (o.round ? [{ label: o.round.left ? `Skip this one (${o.round.left} more)` : 'Skip this one', run: () => void skip() }, { label: 'Stop after this one', run: () => void stopRound() }] : []);

  const say = (status: string, extra: Partial<PanelView> = {}) => o.render({ status, groups: [], actions: [], ...extra });
  /** This form can't be filled now: in a round the next one follows. */
  async function leave(why: string) {
    if (!o.round) return say(why, { actions: [again] });
    say(`${why} Opening the next one…`);
    await sleep(3000);
    await skip();
  }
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

    const check = checkOpen();
    const send = findSend(form);
    const next = !send && hasNextStep(form);
    const ready = !open.length && !check;
    const status = open.length
      ? `${open.length} ${open.length === 1 ? 'question needs' : 'questions need'} your answer.`
      : check
        ? `This site has a human check. Please do it yourself.${o.round && !usersTurn ? ' QwikApply then sends the form.' : ''}`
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
      actions: [...(canSend ? [{ label: 'Submit for me', run: () => void submit(), primary: true, disabled: !ready }] : []), ...(fresh ? [{ label: fresh === 1 ? 'Save my answer for next time' : `Save my ${fresh} answers for next time`, run: () => void keep() }] : []), again, ...roundActions()],
    };
  }

  async function finish(outcome: PageOutcome, why = 'The site did not accept the form. Fix the marked fields, then send it again.') {
    if (outcome === 'submitted') endCheck('closed');
    await api.report(started!.applicationId, outcome, url()).catch(() => undefined);
    if (outcome === 'not_sent') {
      problem = why;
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
        const now = view();
        o.render(now);
        if (o.round && !usersTurn) {
          if (openQuestions(root()).length) usersTurn = true;
          else if (now.actions.some((a) => a.primary && !a.disabled) && !newAnswers().length) steady++;
          else steady = 0;
          if (steady >= ROUND_STEADY) await submit();
        }
      }
      await sleep(1000);
    }
  }

  async function submit() {
    if (phase !== 'review' || !started) return;
    const form = root();
    const send = findSend(form);
    // The page may have changed since the panel was drawn.
    if (!send || openQuestions(form).length || checkOpen()) return o.render(view());
    if (form instanceof (doc.defaultView as any).HTMLFormElement && !(form as unknown as HTMLFormElement).noValidate && !(form as unknown as HTMLFormElement).reportValidity()) {
      problem = 'The site marks a field that needs fixing.';
      return o.render(view());
    }
    phase = 'sending';
    usersTurn = true;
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
      if ((phase as string) !== 'sending') return; // the user went on to the next one
      if (isSent(doc)) return finish('submitted');
      if (checkOpen()) {
        if (!asked) say('The site asks for a human check. Please do it yourself and finish on the page.', { actions: o.round ? [roundActions()[0]] : [] });
        asked = true;
        // Still open after all this time: the site has not taken the form.
        if (i > 600) {
          endCheck('left');
          return finish('not_sent', 'The check was not done in time, so nothing was sent.');
        }
        continue; // the user is busy with it
      }
      if (asked) {
        asked = false;
        say('Sending…');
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
    // These pages draw their form after they have loaded.
    for (let i = 0; o.round && i < 15 && !findApplicationForm(doc); i++) await sleep(1000);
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
        return leave(o.round ? 'There is no application form here, so the job may be closed.' : 'There is no application form here yet. Press Apply on the page, then fill again.');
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
      if (o.round && started.applicationId !== o.round.applicationId) throw new Error('This is another job than the one that was waiting.');
      await attachResume(form);
      await runAutofill(root(), opts);
      stopWatch ??= watchForNewFields(doc, root, opts);
      phase = 'review';
      if (before !== 'review') void watch();
      else o.render(view());
    } catch (e) {
      phase = before;
      if (o.round && before === 'idle') return leave((e as Error).message);
      say((e as Error).message, { actions: [again] });
      if (before === 'review') problem = (e as Error).message;
    }
  }

  /** The page changed while signing in or creating an account: carry on from there. */
  const resumeAccount = () => void accounts?.run(true);

  return { fill, resumeAccount };
}
