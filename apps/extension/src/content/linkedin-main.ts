/**
 * Runs on LinkedIn pages the user opens, once they pressed "Connect LinkedIn" in the popup. It tells QwikApply whether
 * they are signed in, and on a job with Easy Apply it offers a button to fill the form. It opens no pages, presses
 * nothing and collects nothing.
 */
import { jobNames, linkedInJobUrl, signInState } from '../shared/linkedin';
import type { BgRequest, BgResponse, EasyApplyStatus } from '../shared/types';
import { banner } from './banner';
import { detectBlocker, findModal, readJobPage } from './easy-apply';
import { pageProblem } from './job-fit';

declare global {
  interface Window {
    /** The job the button was last offered for, so moving around one page does not offer it again. */
    __qwikapplyOffered?: string;
  }
}

async function send<T>(msg: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function offer(url: string) {
  if (window.__qwikapplyOffered === url) return;
  window.__qwikapplyOffered = url;
  // The job's own part of the page shows up after the address changes.
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (linkedInJobUrl(location.href) !== url) return;
    if (detectBlocker(document) || findModal(document)) return;
    const page = readJobPage(document);
    if (page.kind === 'external' || page.kind === 'applied') return;
    if (page.kind !== 'ready') continue;
    const status = await send<EasyApplyStatus>({ type: 'easyStatus' });
    if (!status.allowed || pageProblem(status, jobNames(page.label, document.title).title ?? '')) return;
    banner(`You can fill this Easy Apply form with QwikApply. You check it and press Submit. ${status.startedToday} of ${status.dailyLimit} used today.`, {
      label: 'Fill this form',
      run: () => void send({ type: 'easyRun' }).catch((e: Error) => banner(e.message)),
    });
    return;
  }
}

void (async () => {
  // LinkedIn draws its menu after the page has loaded.
  let state = signInState(document, location.href);
  for (let i = 0; !state && i < 20; i++) {
    await sleep(500);
    state = signInState(document, location.href, i >= 9);
  }
  if (state) await send({ type: 'linkedInState', state });
  const url = linkedInJobUrl(location.href);
  if (url && state !== 'signed_out') await offer(url);
})().catch(() => undefined); // not linked, or the app is not running: the page stays as it is
