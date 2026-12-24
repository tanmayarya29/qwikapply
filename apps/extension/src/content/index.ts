/** Injected into the page the user has open when they press "Fill this application" in the popup. */
import type { AnswerResult, BgRequest, BgResponse, PageStarted, ResumeFile } from '../shared/types';
import { createFlow } from './apply-flow';
import { banner } from './banner';
import { isSent } from './page';
import { createPanel } from './panel';

declare global {
  interface Window {
    __qwikapplyLoaded?: boolean;
  }
}

async function send<T>(msg: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
}

if (!window.__qwikapplyLoaded) {
  window.__qwikapplyLoaded = true;
  let ui: { fill: () => void } | null = null;

  const open = () => {
    if (ui) return ui.fill();
    const panel = createPanel();
    const flow = createFlow({
      doc: document,
      render: panel.render,
      openTab: (url) => void window.open(url, '_blank', 'noopener'),
      api: {
        start: (job) => send<PageStarted>({ type: 'pageStart', ...job }),
        answers: async (url, fields) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url, fields })).answers,
        resume: (applicationId) => send<ResumeFile | null>({ type: 'resumeFile', applicationId }),
        claimSubmit: (applicationId, url) => send({ type: 'pageSubmit', applicationId, url }),
        saveAnswers: (answers) => send<{ saved: number }>({ type: 'saveAnswers', answers }),
        report: (applicationId, outcome, pageUrl) => send({ type: 'pageResult', applicationId, outcome, pageUrl }),
      },
    });
    ui = {
      fill: () => {
        panel.reopen();
        void flow.fill();
      },
    };
    ui.fill();
  };

  chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type === 'qwik:fill') {
      sendResponse({ ok: true });
      open();
    } else if (msg?.type === 'qwik:sent?') {
      // The site moved to a new page after the form: does it say the application arrived?
      sendResponse({ ok: true, sent: isSent(document) });
    } else if (msg?.type === 'qwik:notice') {
      sendResponse({ ok: true });
      banner(String((msg as { text?: unknown }).text ?? ''));
    }
  });
}
