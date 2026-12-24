/**
 * Injected on demand (chrome.scripting.executeScript) when the user clicks "Autofill this page".
 * Fills fields from the QwikApply profile. It NEVER clicks submit/next: the user reviews and submits.
 */
import type { AnswerResult, AutofillSummary, BgResponse, FieldDescriptor } from '../shared/types';
import { runAutofill, watchForNewFields } from './autofill';

declare global {
  interface Window {
    __qwikapplyLoaded?: boolean;
  }
}

async function fetchAnswers(url: string, fields: FieldDescriptor[]): Promise<AnswerResult[]> {
  const res: BgResponse<{ answers: AnswerResult[] }> = await chrome.runtime.sendMessage({ type: 'answers', url, fields });
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data.answers;
}

function banner(text: string) {
  const id = 'qwikapply-banner';
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement('div');
    host.id = id;
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    const sr = host.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<style>.b{font:13px/1.4 system-ui,sans-serif;background:#111827;color:#f9fafb;padding:10px 14px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:320px}.x{float:right;margin-left:10px;cursor:pointer;opacity:.7;background:none;border:0;color:inherit}</style><div class="b"><button class="x">x</button><div class="t"></div></div>';
    sr.querySelector('.x')!.addEventListener('click', () => host!.remove());
    document.documentElement.appendChild(host);
  }
  host.shadowRoot!.querySelector('.t')!.textContent = text;
}

function describe(s: AutofillSummary): string {
  const parts = [`QwikApply filled ${s.filled} field${s.filled === 1 ? '' : 's'} (green).`];
  if (s.needsYou) parts.push(`${s.needsYou} required field${s.needsYou === 1 ? '' : 's'} need you (amber).`);
  if (s.files) parts.push(`Attach your resume/files yourself (blue).`);
  parts.push('Review everything, then submit yourself.');
  return parts.join(' ');
}

if (!window.__qwikapplyLoaded) {
  window.__qwikapplyLoaded = true;
  const seen = new WeakSet<Element>();
  let stop: (() => void) | null = null;

  chrome.runtime.onMessage.addListener((msg: any, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type !== 'qwik:autofill') return;
    const opts = { seen, fetchAnswers, url: location.href };
    runAutofill(document, opts)
      .then((summary) => {
        banner(describe(summary));
        stop?.();
        stop = watchForNewFields(document, opts, (s) => banner(describe(s)));
        sendResponse({ ok: true, data: summary });
      })
      .catch((err: Error) => {
        banner(`QwikApply could not autofill: ${err.message}`);
        sendResponse({ ok: false, error: err.message });
      });
    return true; // async response
  });
}
