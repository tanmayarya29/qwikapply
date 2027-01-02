/** Injected into the page the user has open when they press "Fill this application" in the popup. */
import type { AnswerResult, BgRequest, BgResponse, CheckRound, PageStarted, ResumeFile } from '../shared/types';
import type { AccountState, CodeReply, Credentials } from '../vault/messages';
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
  let ui: { fill: () => void; resume: () => void } | null = null;

  const open = (resume = false, round?: CheckRound) => {
    if (ui) return resume ? ui.resume() : ui.fill();
    const panel = createPanel();
    const flow = createFlow({
      doc: document,
      render: panel.render,
      accounts: {
        state: () => send<AccountState>({ type: 'accountState' }),
        signIn: (step, again) => send<Credentials>({ type: 'accountSignIn', step, again }),
        wantCreate: () => send({ type: 'accountWantCreate' }),
        create: (maxLength) => send<Credentials>({ type: 'accountCreate', maxLength }),
        pressed: () => send({ type: 'accountPressed' }),
        outcome: (outcome) => send({ type: 'accountOutcome', outcome }),
        code: () => send<CodeReply>({ type: 'accountCode' }),
        openVault: () => send({ type: 'accountOpenVault' }),
      },
      round: round && {
        ...round,
        skip: () => send({ type: 'checksSkip', applicationId: round.applicationId }),
        stop: () => send({ type: 'checksStop' }),
      },
      openTab: (url) => void window.open(url, '_blank', 'noopener'),
      api: {
        start: (job) => send<PageStarted>({ type: 'pageStart', ...job }),
        answers: async (url, fields) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url, fields, ...(round ? { applicationId: round.applicationId, round: true } : {}) })).answers,
        resume: (applicationId) => send<ResumeFile | null>({ type: 'resumeFile', applicationId }),
        claimSubmit: (applicationId, url) => send({ type: 'pageSubmit', applicationId, url, round: !!round }),
        saveAnswers: (answers) => send<{ saved: number }>({ type: 'saveAnswers', answers }),
        report: (applicationId, outcome, pageUrl) => send({ type: 'pageResult', applicationId, outcome, pageUrl }),
        check: (applicationId, check) => send({ type: 'pageCheck', applicationId, check }),
      },
    });
    ui = {
      fill: () => {
        panel.reopen();
        void flow.fill();
      },
      resume: () => {
        panel.reopen();
        flow.resumeAccount();
      },
    };
    if (resume) ui.resume();
    else ui.fill();
  };

  chrome.runtime.onMessage.addListener((msg: { type?: string; round?: CheckRound }, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type === 'qwik:fill') {
      sendResponse({ ok: true });
      open(false, msg.round);
    } else if (msg?.type === 'qwik:account') {
      sendResponse({ ok: true });
      open(true);
    } else if (msg?.type === 'qwik:sent?') {
      // The site moved to a new page after the form: does it say the application arrived?
      sendResponse({ ok: true, sent: isSent(document) });
    } else if (msg?.type === 'qwik:notice') {
      sendResponse({ ok: true });
      banner(String((msg as { text?: unknown }).text ?? ''));
    }
  });
}
