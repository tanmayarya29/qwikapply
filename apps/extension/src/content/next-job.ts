import { linkedInJobUrl } from '../shared/linkedin';
import type { BgRequest, BgResponse, NextJobRules, RunJob } from '../shared/types';
import { banner } from './banner';
import { closeSentNotice, detectConfirmation, findModal } from './easy-apply';
import { jobUrl, nextCard, nextPage, readCards } from './search-list';

export async function send<T>(msg: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * After the user pressed "Fill next job": opens the next good job on the list, and its form is filled when it shows.
 * arrived: the press was made elsewhere and led to this list, so the job it opened with counts too. True when that is the one.
 */
async function go(arrived = false): Promise<boolean> {
  const stay = (text: string, retry = false) => {
    banner(text, ...(retry ? [nextJob] : []));
    return false;
  };
  banner('Looking for the next good job…');
  await closeSentNotice(document, sleep);
  if (findModal(document)) {
    if (await worksAlone()) {
      await send({ type: 'autoEnd', end: 'stopped', note: 'A window was open over the list.' });
      return false;
    }
    return stay('Finish or close the open form first.', true);
  }
  const here = linkedInJobUrl(location.href);
  if (!here || !readCards(document).length) {
    await send({ type: 'linkedInNext' });
    return false;
  }
  const by = await send<NextJobRules>({ type: 'linkedInNextRules' });
  let cards = readCards(document);
  const skip = arrived ? null : here;
  let pick = nextCard(cards, by, skip);
  const more = pick ? null : nextPage(document);
  if (more) {
    const first = cards[0].id;
    more.click();
    for (let i = 0; i < 20 && !pick; i++) {
      await sleep(500);
      cards = readCards(document);
      if (cards.length && cards[0].id !== first) pick = nextCard(cards, by, skip);
    }
  }
  if (!pick && (await worksAlone())) {
    await send({ type: 'autoEnd', end: 'empty' });
    return false;
  }
  if (!pick) return stay('No more good jobs on this page of the search. Go to its next page, or come back later for new ones.');
  if (jobUrl(pick.id) === here) return true;
  await send({ type: 'linkedInGoing', url: jobUrl(pick.id) });
  pick.el.click();
  return false;
}

/** Whether this is the tab that works by itself, for a user who turned that on. */
export const worksAlone = async () => (await send<{ auto: boolean }>({ type: 'autoRun?' })).auto;

/** Between two jobs, so that the tab goes through a list at an easy pace. */
const PAUSE_MS = 4000;

/** One line about a job for the list the user sees on the LinkedIn page. */
export const runJob = (job: { title?: string | null; company?: string | null }, why: string): RunJob => ({
  title: (job.title || 'A job on LinkedIn').slice(0, 200),
  company: job.company?.slice(0, 200) || undefined,
  why: why.slice(0, 300),
});

/** In that tab: this job is not one to apply to, so look at the next, or end when enough were passed over. */
export async function passOver(url?: string, job?: RunJob): Promise<void> {
  await sleep(PAUSE_MS);
  if (!(await send<{ more: boolean }>({ type: 'autoPassed', url, job })).more) return void (await send({ type: 'autoEnd', end: 'empty' }));
  // A page with only this job on it has no list to go on with.
  if (!readCards(document).length) return void (await send({ type: 'autoEnd', end: 'done' }));
  await go();
}

/** In that tab: this job was submitted, so mark it opened and move on without counting it as passed over. */
export async function advanceAfterSubmit(url?: string, job?: RunJob): Promise<void> {
  await sleep(PAUSE_MS);
  await send({ type: 'autoAdvance', url, job });
  await closeSentNotice(document, sleep);
  // LinkedIn's thank-you would not close. Nothing is wrong: a fresh tab takes the next job.
  if (detectConfirmation(document)) return void (await send({ type: 'autoEnd', end: 'done' }));
  if (!readCards(document).length) return void (await send({ type: 'autoEnd', end: 'done' }));
  await go();
}

export const chooseOnArrival = () => go(true);

export const advanceJob = () => go(false);

export const nextJob = { label: 'Fill next job', run: () => void go().catch((e: Error) => banner(e.message, nextJob)) };
