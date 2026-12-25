/**
 * Runs on LinkedIn pages the user opens, once they pressed "Connect LinkedIn" in the popup. It tells QwikApply whether
 * they are signed in, and on a job it shows how well the job fits and whether a visa is offered, with buttons to fill the
 * Easy Apply form or go to the next job. It presses nothing, sends no job text anywhere, and opens a page only when the
 * user presses "Next job".
 */
import { jobNames, linkedInJobUrl, signInState } from '../shared/linkedin';
import type { BgRequest, BgResponse, EasyApplyStatus, LinkedInJobFacts } from '../shared/types';
import { banner } from './banner';
import { detectBlocker, findModal, readJobPage } from './easy-apply';
import { pageProblem } from './job-fit';
import { readJobDescription } from './job-text';
import { jobVerdict } from './job-verdict';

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
    if (page.kind === 'none') continue;
    const next = { label: 'Next job', run: () => void send({ type: 'linkedInNext' }).catch((e: Error) => banner(e.message)) };
    if (page.kind === 'applied') return banner('LinkedIn says you have already applied to this job.', next);
    const names = jobNames(page.kind === 'ready' ? page.label : '', document.title);
    const status = await send<EasyApplyStatus>({ type: 'easyStatus' });
    if (!status.enabled || !status.available) return;
    const facts = await send<LinkedInJobFacts>({ type: 'linkedInJob', url, company: names.company });
    const about = jobVerdict(facts, names.title ?? '', readJobDescription(document));
    const say = (rest: string) => [about, rest].filter(Boolean).join('\n');
    if (page.kind === 'external') return banner(say('This job takes applications on the company’s own site. Open it there to fill it.'), next);
    const problem = pageProblem(status, names.title ?? '') ?? (status.allowed ? null : status.reason);
    if (problem) {
      const at = status.code === 'too_soon' && status.nextAllowedAt ? new Date(status.nextAllowedAt) : null;
      banner(say(at ? `${problem} You can fill this one at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : problem), next);
      // Offer it again when the pause is over, if the user is still on this job.
      if (at) {
        setTimeout(() => {
          window.__qwikapplyOffered = undefined;
          void offer(url).catch(() => undefined);
        }, Math.max(0, at.getTime() - Date.now()) + 1000);
      }
      return;
    }
    banner(
      say(`You check the form and press Submit. ${status.startedToday} of ${status.dailyLimit} used today.`),
      { label: 'Fill this form', run: () => void send({ type: 'easyRun' }).catch((e: Error) => banner(e.message)) },
      next,
    );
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
