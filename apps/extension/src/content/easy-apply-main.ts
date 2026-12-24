/**
 * Injected by the background worker into the Easy Apply tab (chrome.scripting.executeScript). Runs the step
 * machine and reports the result back to the worker; the worker owns reporting to the API and closing the tab.
 */
import type { AnswerResult, BgResponse, EasyApplyResult, FieldDescriptor, ResumeFile } from '../shared/types';
import { runEasyApply } from './easy-apply';

declare global {
  interface Window {
    __qwikapplyAuto?: boolean;
  }
}

async function send<T>(msg: unknown): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
}

if (!window.__qwikapplyAuto) {
  window.__qwikapplyAuto = true;
  chrome.runtime.onMessage.addListener((msg: any, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type !== 'qwik:easyapply') return;
    const { applicationId, mayAutoSubmit, eligibility } = msg as {
      applicationId: string;
      mayAutoSubmit: boolean;
      eligibility?: { title?: string; maxYearsRequired: number | null; graduationYears: number[] };
    };
    sendResponse({ ok: true }); // started; the result comes back as an 'autoDone' message
    runEasyApply(document, {
      mayAutoSubmit,
      eligibility,
      url: location.href,
      fetchAnswers: async (url: string, fields: FieldDescriptor[]) =>
        (await send<{ answers: AnswerResult[] }>({ type: 'answers', url, fields })).answers,
      getResume: () => send<ResumeFile | null>({ type: 'resumeFile', applicationId }),
      beforeSubmit: async () => {
        await send({ type: 'beforeSubmit', applicationId });
        return true;
      },
    })
      .catch((err: Error): EasyApplyResult => ({ outcome: 'failed', reason: 'script_error' }))
      .then((result) => send({ type: 'autoDone', applicationId, result, pageUrl: location.href }).catch(() => undefined));
  });
}
