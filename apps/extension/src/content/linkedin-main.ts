/**
 * Runs on LinkedIn pages the user opens, once they pressed "Connect LinkedIn" in the popup. It tells QwikApply whether
 * they are signed in, and on a job it shows how well the job fits and whether a visa is offered, with buttons to fill the
 * Easy Apply form or go to the next job. It sends no job text anywhere. It opens a job and starts its form when the user
 * presses "Fill next job", one job for each press. For a user who turned on applying by itself, the extension's own tab
 * does the same without the press, and passes over every job that is not a clear fit. A second switch lets that tab write
 * to people too (reach-main.ts).
 */
import { companyApplyUrl, jobNames, linkedInJobUrl, signInState } from '../shared/linkedin';
import type { EasyApplyStatus, LinkedInJobFacts } from '../shared/types';
import { banner, closeBanner } from './banner';
import { detectBlocker, findModal, readJobPage } from './easy-apply';
import { updateWaiting } from './finish-update';
import { pageProblem } from './job-fit';
import { readJobDescription } from './job-text';
import { GOOD_FIT, jobFit, jobVerdict, needsVisa } from './job-verdict';
import { chooseOnArrival, nextJob, passOver, send, sleep, worksAlone } from './next-job';
import { reachPeople } from './reach-main';
import { readCards } from './search-list';

declare global {
  interface Window {
    /** The job the button was last offered for, so moving around one page does not offer it again. */
    __qwikapplyOffered?: string;
    /** The description last read, and whose it was: the search page shows the old one for a moment after the job changes. */
    __qwikapplyRead?: { url: string; text: string };
  }
}

const fill = () => {
  banner('Opening the form…');
  send({ type: 'easyRun' }).catch((e: Error) => banner(e.message, { label: 'Fill this form', run: fill }, nextJob));
};

/** LinkedIn asks for something only the user can do. Everything rests, and the tab stays open for them. */
async function steppedIn(wall: 'login_wall' | 'captcha' | 'warning') {
  if (wall !== 'login_wall') await send({ type: 'linkedInHold', reason: wall });
  await send({ type: 'autoEnd', end: 'stopped' });
}

const READING = 'Reading this job…';

/** wanted: the user already asked for this job's form, by pressing "Fill next job". */
async function offer(url: string, wanted = false): Promise<void> {
  // The app can take a while to answer: say that something is happening.
  const slow = setTimeout(() => {
    if (linkedInJobUrl(location.href) === url && !findModal(document) && !window.__qwikapplyBanner) banner(READING);
  }, 2500);
  try {
    await look(url, wanted);
  } catch (e) {
    const again = () => {
      window.__qwikapplyOffered = undefined;
      void offer(url, wanted);
    };
    if (window.__qwikapplyBanner && linkedInJobUrl(location.href) === url) banner((e as Error).message, { label: 'Try again', run: again });
  } finally {
    clearTimeout(slow);
    if (window.__qwikapplyBanner?.host.shadowRoot?.querySelector('.t')?.textContent === READING && linkedInJobUrl(location.href) === url) closeBanner();
  }
}

async function look(url: string, wanted: boolean) {
  if (window.__qwikapplyOffered === url) return;
  window.__qwikapplyOffered = url;
  if (!wanted) {
    const { ask } = await send<{ ask: 'fill' | 'choose' | null }>({ type: 'linkedInArrived', url });
    if (ask === 'choose') {
      for (let i = 0; i < 20 && !readCards(document).length; i++) await sleep(500);
      if (!(await chooseOnArrival())) return;
    }
    wanted = !!ask;
  }
  const alone = wanted && (await worksAlone());
  if (window.__qwikapplyBanner) banner(READING);
  // The job's own part of the page shows up after the address changes.
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (linkedInJobUrl(location.href) !== url) return;
    const wall = detectBlocker(document);
    if (wall && alone) return steppedIn(wall);
    if (wall || findModal(document)) return;
    const page = readJobPage(document);
    if (page.kind === 'none') continue;
    const description = readJobDescription(document);
    const read = window.__qwikapplyRead;
    if (i < 12 && (!description || (read && read.url !== url && read.text === description))) continue;
    window.__qwikapplyRead = { url, text: description };
    const next = nextJob;
    if (alone && page.kind !== 'ready') return passOver();
    if (page.kind === 'applied') return banner('LinkedIn says you have already applied to this job.', next);
    const names = jobNames(page.kind === 'ready' ? page.label : '', document.title);
    const applyUrl = page.kind === 'external' ? companyApplyUrl(page.href) : null;
    const status = await send<EasyApplyStatus>({ type: 'easyStatus', url });
    // Easy Apply being off says nothing about applying on a company's own site.
    if (page.kind === 'ready' && (!status.enabled || !status.available)) return;
    const facts = await send<LinkedInJobFacts>({ type: 'linkedInJob', url, company: names.company, ...(applyUrl ? { applyUrl } : {}) });
    const about = jobVerdict(facts, names.title ?? '', description);
    const say = (rest: string) => [about, rest].filter(Boolean).join('\n');
    if (page.kind === 'external') {
      if (!applyUrl) return banner(say('This job takes applications on the company’s own site. Press LinkedIn’s Apply button, then the QwikApply icon there to fill the form.'), next);
      const open = { label: 'Open the form', run: () => void window.open(applyUrl, '_blank', 'noopener') };
      if (!facts.canApply) return banner(say('This job takes applications on the company’s own site. Open the form, then press the QwikApply icon there to fill it.'), open, next);
      const apply = () => {
        banner('Starting…');
        send({ type: 'linkedInCompanyApply', url, applyUrl, company: names.company }).then(
          () => banner('QwikApply is applying on the company’s own site. If it needs an answer from you, it shows up in your Inbox.', next),
          (e: Error) => banner(e.message, open, next),
        );
      };
      return banner(say('QwikApply can send this application on the company’s own site.'), { label: 'Apply for me', run: apply }, next);
    }
    const fit = jobFit(facts, names.title ?? '', description);
    const starts = wanted && (!fit || fit.score >= GOOD_FIT);
    const problem = pageProblem(status, names.title ?? '') ?? (status.allowed ? null : status.reason);
    if (problem && alone) return status.allowed ? passOver() : void (await send({ type: 'autoEnd', end: 'done' }));
    if (problem) {
      const at = status.code === 'too_soon' && status.nextAllowedAt ? new Date(status.nextAllowedAt) : null;
      banner(say(at ? `${problem} ${starts ? 'This form starts by itself' : 'You can fill this one'} at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : problem), next);
      // Offer it again when the pause is over, if the user is still on this job.
      if (at) {
        setTimeout(() => {
          window.__qwikapplyOffered = undefined;
          void offer(url, wanted);
        }, Math.max(0, at.getTime() - Date.now()) + 1000);
      }
      return;
    }
    if (alone) return fit && fit.score >= GOOD_FIT && !needsVisa(facts, description) ? fill() : passOver();
    if (starts) return fill();
    banner(
      say(`You check the form and press Submit. ${status.startedToday} of ${status.dailyLimit} used today.`),
      { label: 'Fill this form', run: fill },
      next,
    );
    return;
  }
}

void (async () => {
  if (linkedInJobUrl(location.href) && (await updateWaiting(__QWIKAPPLY_BUILD__))) return;
  // LinkedIn draws its menu after the page has loaded.
  let state = signInState(document, location.href);
  for (let i = 0; !state && i < 20; i++) {
    await sleep(500);
    state = signInState(document, location.href, i >= 9);
  }
  if (state) void send({ type: 'linkedInState', state }).catch(() => undefined);
  const wall = detectBlocker(document) ?? (state === 'signed_out' ? 'login_wall' : null);
  if (wall && (await worksAlone())) return steppedIn(wall);
  if (state !== 'signed_out' && (await reachPeople(steppedIn))) return;
  const url = linkedInJobUrl(location.href);
  if (url && state !== 'signed_out') await offer(url);
})().catch(() => undefined); // not linked, or the app is not running: the page stays as it is
