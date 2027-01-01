/**
 * Injected into a LinkedIn job page when the user presses "Fill this form", or by the tab that works by itself. Checks the
 * page against the user's own rules, asks the server whether their limits allow it and fills the form. At Submit it stops
 * and watches for the confirmation, unless the user turned on sending by itself: then it presses Submit too.
 */
import { jobNames, linkedInJobUrl } from '../shared/linkedin';
import type { AnswerResult, EasyApplyStatus, FieldDescriptor, FillResult, ResumeFile, SavedAnswer, StopReason } from '../shared/types';
import { FOR_THIS_JOB } from './apply-flow';
import type { FieldItem } from './autofill';
import { banner } from './banner';
import { closeEasyApplyModal, closeSentNotice, detectBlocker, fillEasyApply, findModal, findSubmit, pressSubmit, readJobPage, waitForUser } from './easy-apply';
import { pageProblem } from './job-fit';
import { advanceAfterSubmit, advanceJob, nextJob, passOver, runJob, send, sleep } from './next-job';
import { buildPageSnapshot } from './page-snapshot';
import type { PageSnapshotAnalysis } from '../shared/types';
import { currentValue } from './page';

declare global {
  interface Window {
    __qwikapplyEasy?: boolean;
  }
}

const STOP_TEXT: Record<StopReason, string> = {
  captcha: 'LinkedIn is asking for a human check. Please do it yourself. Easy Apply filling now rests for a day.',
  warning: 'LinkedIn is showing a warning. Please read it. Easy Apply filling now rests for a day.',
  login_wall: 'Sign in to LinkedIn, then open the job again.',
  question_unanswered: 'These need your answer:',
  resume_unavailable: 'There is no resume file in QwikApply to attach. Attach one here yourself, then carry on.',
  resume_upload_failed: 'The resume could not be attached. Attach it yourself, then carry on.',
  form_changed: 'This form does not look as expected. Please finish it yourself.',
  closed: 'The form was closed, so nothing was sent.',
  unconfirmed: 'Submit was pressed, but LinkedIn showed no confirmation. Look under “My jobs” on LinkedIn. We won’t try this one again.',
  error: 'Something went wrong. Please finish the form yourself.',
};
const WALLS: StopReason[] = ['captcha', 'warning', 'login_wall'];
const CAN_CARRY_ON: StopReason[] = ['question_unanswered', 'resume_unavailable', 'resume_upload_failed'];

const again = { label: 'Fill this form', run: () => void run() };

/** What the user typed here that QwikApply could not answer and that another job may ask too. */
function typedAnswers(items: FieldItem[], company = ''): SavedAnswer[] {
  return items
    .filter((i) => i.state === 'needs' && i.target.elements[0].isConnected && !['checkbox', 'file'].includes(i.target.descriptor.fieldType))
    .map((i) => ({ key: i.target.descriptor.key, question: i.target.descriptor.label, answer: currentValue(i.target) }))
    .filter((a) => a.question && a.answer && a.answer.length <= 2000 && !FOR_THIS_JOB.test(a.question) && !(company && a.question.toLowerCase().includes(company.toLowerCase())));
}

/** Only on the user's press: keeps the answers for the next forms, then goes on. */
async function saveAndCarryOn(items: FieldItem[], company?: string) {
  const answers = typedAnswers(items, company);
  if (answers.length) await send({ type: 'saveAnswers', answers });
  await run();
}

let busy = false;
/** Goes up with each run, so an earlier one stops speaking for the page. */
let current = 0;
async function run() {
  if (busy) return;
  busy = true;
  const mine = ++current;
  banner('Opening the form…');
  let applicationId: string | null = null;
  const report = (outcome: 'ready' | 'submitted' | 'stopped', reason?: StopReason, questions?: FieldDescriptor[]) =>
    applicationId ? send({ type: 'easyResult', applicationId, outcome, reason, questions }) : Promise.resolve();
  let alone = false;
  let autoContinue = false;
  let jobUrl: string | undefined;
  /** In the tab that works by itself, this job is over. */
  let names: { title?: string; company?: string } = {};
  const end = (how: 'done' | 'stopped', why: string) => (alone ? send({ type: 'autoEnd', end: how, job: runJob(names, why) }) : Promise.resolve());
  const moveOn = async (note: string, why = note) => {
    banner(`${note} Moving to the next job…`, nextJob);
    const closed = await closeEasyApplyModal(document, sleep);
    if (!closed) {
      const blocker = detectBlocker(document);
      if (alone) {
        if (blocker && blocker !== 'login_wall') await send({ type: 'linkedInHold', reason: blocker }).catch(() => undefined);
        await end('stopped', blocker ? STOP_TEXT[blocker] : `${why} Its form could not be closed.`);
      } else {
        banner(blocker ? 'LinkedIn is asking for a check or showing a warning. Please deal with it yourself.' : 'Close the open form before moving to the next job.', nextJob);
      }
      return;
    }
    if (alone) return passOver(jobUrl, runJob(names, why));
    await sleep(1500);
    await advanceJob().catch((e: Error) => banner(e.message, nextJob));
  };
  try {
    alone = (await send<{ auto: boolean }>({ type: 'autoRun?' })).auto;
    const url = linkedInJobUrl(location.href);
    if (!url) {
      banner('Open a LinkedIn job first.');
      if (alone) await end('done', 'The job was no longer open.');
      return;
    }
    jobUrl = url;
    const wall = detectBlocker(document);
    if (wall) {
      banner(wall === 'login_wall' ? STOP_TEXT.login_wall : 'LinkedIn is asking for a check or showing a warning. Please deal with it yourself first.');
      if (alone) {
        if (wall !== 'login_wall') await send({ type: 'linkedInHold', reason: wall }).catch(() => undefined);
        await end('stopped', STOP_TEXT[wall]);
      }
      return;
    }
    const page = readJobPage(document);
    if (page.kind === 'external') {
      banner('This job takes applications on the company’s own site. Open it there and use Autofill.', nextJob);
      if (alone) await passOver(jobUrl, runJob(names, 'It takes applications on the company’s own site.'));
      return;
    }
    if (page.kind === 'applied') {
      banner('LinkedIn says you have already applied to this job.', nextJob);
      if (alone) await passOver(jobUrl, runJob(names, 'You have already applied to it.'));
      return;
    }
    if (page.kind === 'none') {
      banner('There is no Easy Apply button on this page.', nextJob);
      if (alone) await passOver(jobUrl, runJob(names, 'It has no Easy Apply button.'));
      return;
    }

    const status = await send<EasyApplyStatus>({ type: 'easyStatus', url });
    autoContinue = status.auto && (alone || status.autoNow);
    names = jobNames(page.label, document.title);
    const problem = pageProblem(status, names.title ?? '');
    if (problem) {
      banner(problem, nextJob);
      if (alone) return void (await passOver(jobUrl, runJob(names, problem)));
      return;
    }

    // The server has the last word on switches, limits and pauses.
    applicationId = (await send<{ applicationId: string }>({ type: 'easyStart', url, ...names })).applicationId;
    banner('Filling the form…');
    const id = applicationId;
    const items: FieldItem[] = [];
    const result: FillResult = await fillEasyApply(document, {
      url,
      fetchAnswers: async (u: string, fields: FieldDescriptor[]) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url: u, fields })).answers,
      getResume: () => send<ResumeFile | null>({ type: 'resumeFile', applicationId: id }),
      onItem: (i) => items.push(i),
    });

    if (result.outcome === 'stopped') {
      const asks = result.questions.map((q) => `\n• ${q.label}`).join('');
      const carryOn = { label: 'Carry on filling', run: () => void run() };
      const keep = {
        label: 'Save answers and carry on',
        run: () => void saveAndCarryOn(items, names.company).catch((e: Error) => banner(`Your answers were not saved: ${e.message}`, carryOn)),
      };
      const canKeep = result.reason === 'question_unanswered' && items.some((i) => i.state === 'needs');
      banner(`${STOP_TEXT[result.reason]}${asks}`, ...(canKeep ? [keep] : []), ...(CAN_CARRY_ON.includes(result.reason) ? [carryOn] : []));
      const byItself = status.auto && result.reason === 'question_unanswered';
      if (result.reason === 'form_changed') {
        const analysis = await send<PageSnapshotAnalysis>({ type: 'analyzePage', snapshot: buildPageSnapshot(document, location.href) }).catch(() => null);
        if (analysis?.blocker) {
          banner(analysis.reasoning, nextJob);
          await report('stopped', analysis.blocker);
          if (analysis.blocker !== 'login_wall') await send({ type: 'linkedInHold', reason: analysis.blocker }).catch(() => undefined);
          if (alone) await end('stopped', STOP_TEXT[analysis.blocker]);
          return;
        }
      }
      await report('stopped', result.reason, byItself ? result.questions : undefined);
      if (WALLS.includes(result.reason)) {
        if (alone) await end('stopped', STOP_TEXT[result.reason]);
        return;
      }
      if (autoContinue) {
        return void (await moveOn(
          result.reason === 'question_unanswered'
            ? 'Saved unknown questions to Inbox.'
            : `Skipped (${result.reason.replace(/_/g, ' ')}).`,
          result.reason === 'question_unanswered' ? 'It asks something only you can answer. The question is in your Inbox.' : STOP_TEXT[result.reason],
        ));
      }
      if (alone) return void (await end('done', STOP_TEXT[result.reason]));
      if (result.reason === 'closed') return banner(STOP_TEXT.closed, again, nextJob);
      // The user may finish the form without us.
      if (CAN_CARRY_ON.includes(result.reason) || result.reason === 'form_changed') void follow(mine, report, false).catch(() => undefined);
      return;
    }

    const submit = findSubmit(document);
    submit?.scrollIntoView({ block: 'center' });
    if (submit) submit.style.outline = '3px solid #16a34a';
    if (submit && status.auto) {
      banner('Every answer is known. Sending…');
      await send({ type: 'easySubmit', applicationId: id });
      const sent = await pressSubmit(document);
      await (sent === 'submitted' ? report('submitted') : report('stopped', sent));
      if (sent === 'submitted' && autoContinue) {
        banner('Sent, and recorded in QwikApply. Moving to the next job…', nextJob);
        await closeSentNotice(document, sleep);
        if (alone) return void (await advanceAfterSubmit(jobUrl, runJob(names, 'Sent.')));
        await sleep(1500);
        return void (await advanceJob().catch((e: Error) => banner(e.message, nextJob)));
      }
      banner(sent === 'submitted' ? 'Sent, and recorded in QwikApply.' : STOP_TEXT[sent], nextJob);
      return void (await end(sent === 'submitted' ? 'done' : 'stopped', sent === 'submitted' ? 'Sent.' : STOP_TEXT[sent]));
    }
    banner(`The form is filled${result.resume ? `, with ${result.resume}` : ''}. Check every answer, then press Submit yourself.`);
    await report('ready');
    void follow(mine, report, autoContinue).catch((e: Error) => banner(e.message, nextJob));
  } catch (err) {
    // With the form open, going on from here is better than starting over.
    const message = (err as Error).message;
    banner(message, findModal(document) ? { label: 'Carry on filling', run: () => void run() } : nextJob);
    await report('stopped', 'error').catch(() => undefined);
    const fatalError = /\b(?:unlinked|not linked|401|403|429|limit|cap|paused|network|failed to fetch|offline)\b/i.test(message);
    if (autoContinue && !detectBlocker(document) && (alone || (applicationId !== null && !fatalError))) {
      await moveOn('Skipped after error.', message).catch(() => end('done', message));
      return;
    }
    await end('done', message).catch(() => undefined);
  } finally {
    busy = false;
  }
}

/** Watches for what the user does with the form, to record it. A new run on the page takes over. */
async function follow(mine: number, report: (outcome: 'submitted' | 'stopped', reason?: StopReason) => Promise<unknown>, autoContinue = false) {
  const end = await waitForUser(document);
  if (mine !== current || end === 'timeout') return;
  if (end === 'submitted') {
    await report('submitted');
    if (autoContinue) {
      banner('Sent, and recorded in QwikApply. Moving to the next job…', nextJob);
      await closeSentNotice(document, sleep);
      await sleep(1500);
      await advanceJob().catch((e: Error) => banner(e.message, nextJob));
      return;
    }
    banner('Sent, and recorded in QwikApply.', nextJob);
  } else {
    banner(STOP_TEXT[end], ...(end === 'closed' ? [again, nextJob] : []));
    await report('stopped', end);
  }
}

if (!window.__qwikapplyEasy) {
  window.__qwikapplyEasy = true;
  chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type !== 'qwik:easyapply') return;
    sendResponse({ ok: true });
    void run();
  });
}
