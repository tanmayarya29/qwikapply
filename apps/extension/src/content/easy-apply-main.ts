/**
 * Injected into the LinkedIn job page the user has open when they press "Fill this Easy Apply form" in the popup.
 * Checks the page against the user's own rules, asks the server whether their limits allow it, fills the form and
 * stops at Submit. Then it only watches for the confirmation so the application can be recorded.
 */
import { checkEligibility } from '../shared/eligibility';
import { jobNames, keywordProblem, linkedInJobUrl } from '../shared/linkedin';
import type { AnswerResult, BgRequest, BgResponse, EasyApplyStatus, FieldDescriptor, FillResult, ResumeFile, StopReason } from '../shared/types';
import { banner } from './banner';
import { detectBlocker, fillEasyApply, findSubmit, readJobPage, waitForUser } from './easy-apply';
import { readJobDescription } from './job-text';

declare global {
  interface Window {
    __qwikapplyEasy?: boolean;
  }
}

async function send<T>(msg: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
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
  error: 'Something went wrong. Please finish the form yourself.',
};
const CAN_CARRY_ON: StopReason[] = ['question_unanswered', 'resume_unavailable', 'resume_upload_failed'];

/** Why filling should not start on this page, or null. Reads the page the user is looking at and nothing else. */
function pageProblem(status: EasyApplyStatus, title: string): string | null {
  if (!status.rules) return null;
  const description = readJobDescription(document);
  if (!description) return null;
  const verdict = checkEligibility({ title, description }, status.rules);
  const why = verdict.eligible ? keywordProblem(`${title}\n${description}`, status.rules) : verdict.reason;
  return why ? `This job does not fit your settings: ${why}. To fill it anyway, turn off “Only jobs that fit” in Settings.` : null;
}

let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  let applicationId: string | null = null;
  const report = (outcome: 'ready' | 'submitted' | 'stopped', reason?: StopReason) =>
    applicationId ? send({ type: 'easyResult', applicationId, outcome, reason }) : Promise.resolve();
  try {
    const url = linkedInJobUrl(location.href);
    if (!url) return banner('Open a LinkedIn job first.');
    const wall = detectBlocker(document);
    if (wall) return banner(wall === 'login_wall' ? STOP_TEXT.login_wall : 'LinkedIn is asking for a check or showing a warning. Please deal with it yourself first.');
    const page = readJobPage(document);
    if (page.kind === 'external') return banner('This job takes applications on the company’s own site. Open it there and use Autofill.');
    if (page.kind === 'applied') return banner('LinkedIn says you have already applied to this job.');
    if (page.kind === 'none') return banner('There is no Easy Apply button on this page.');

    const status = await send<EasyApplyStatus>({ type: 'easyStatus' });
    const names = jobNames(page.label, document.title);
    const problem = pageProblem(status, names.title ?? '');
    if (problem) return banner(problem);

    // The server has the last word on switches, limits and pauses.
    applicationId = (await send<{ applicationId: string }>({ type: 'easyStart', url, ...names })).applicationId;
    banner('Filling the form…');
    const id = applicationId;
    const result: FillResult = await fillEasyApply(document, {
      url,
      fetchAnswers: async (u: string, fields: FieldDescriptor[]) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url: u, fields })).answers,
      getResume: () => send<ResumeFile | null>({ type: 'resumeFile', applicationId: id }),
    });

    if (result.outcome === 'stopped') {
      const asks = result.questions.map((q) => q.label).join('; ');
      banner(
        `${STOP_TEXT[result.reason]}${asks ? ` ${asks}` : ''}`,
        CAN_CARRY_ON.includes(result.reason) ? { label: 'Carry on filling', run: () => void run() } : undefined,
      );
      await report('stopped', result.reason);
      return;
    }

    const submit = findSubmit(document);
    submit?.scrollIntoView({ block: 'center' });
    if (submit) submit.style.outline = '3px solid #16a34a';
    banner('The form is filled. Check every answer, then press Submit yourself.');
    await report('ready');

    const end = await waitForUser(document);
    if (end === 'submitted') {
      await report('submitted');
      banner('Sent, and recorded in QwikApply.');
    } else if (end !== 'timeout') {
      banner(STOP_TEXT[end]);
      await report('stopped', end);
    }
  } catch (err) {
    banner((err as Error).message);
    await report('stopped', 'error').catch(() => undefined);
  } finally {
    busy = false;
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
