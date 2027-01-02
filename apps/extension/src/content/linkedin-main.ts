/**
 * Runs on LinkedIn pages the user opens, once they pressed "Connect LinkedIn" in the popup. It tells QwikApply whether
 * they are signed in, and on a job it shows how well the job fits and whether a visa is offered, with buttons to fill the
 * Easy Apply form or go to the next job. It sends no job text anywhere. It opens a job and starts its form when the user
 * presses "Fill next job", one job for each press. For a user who turned on applying by itself, the extension's own tab
 * does the same without the press, with the jobs LinkedIn picked for them and the search in turn, and passes over every
 * job that is not a clear fit. A second switch lets that tab write to people too (reach-main.ts), and a third thing the
 * user can turn on has it read their own profile once a week (own-profile-main.ts).
 */
import { looks } from '../shared/wait';
import { companyApplyUrl, jobNames, linkedInJobUrl, signInState } from '../shared/linkedin';
import type { EasyApplyStatus, LinkedInJobFacts } from '../shared/types';
import { banner, closeBanner } from './banner';
import { detectBlocker, findModal, readJobPage } from './easy-apply';
import { updateWaiting } from './finish-update';
import { pageProblem } from './job-fit';
import { readJobDescription } from './job-text';
import { GOOD_FIT, jobFit, jobVerdict, needsVisa } from './job-verdict';
import { chooseOnArrival, nextJob, passOver, runJob, send, sleep, worksAlone } from './next-job';
import { readOwnProfile } from './own-profile-main';
import { reachPeople } from './reach-main';
import { jobUrl, pickLists, readCards } from './search-list';

declare global {
  interface Window {
    /** The job the button was last offered for, so moving around one page does not offer it again. */
    __qwikapplyOffered?: string;
    /** The description last read, and whose it was: the search page shows the old one for a moment after the job changes. */
    __qwikapplyRead?: { url: string; text: string };
    /** Guards against dual injections for the same LinkedIn URL racing toPicks/readOwnProfile/reachPeople. */
    __qwikapplyMain?: string;
  }
}

const fill = () => {
  banner('Opening the form…');
  send({ type: 'easyRun' }).catch((e: Error) => banner(e.message, { label: 'Fill this form', run: fill }, nextJob));
};

const WALL_NOTE = {
  login_wall: 'LinkedIn asked you to sign in.',
  captcha: 'LinkedIn asked for a check that only you can do.',
  warning: 'LinkedIn showed a warning.',
};

/** LinkedIn asks for something only the user can do. Everything rests, and the tab stays open for them. */
async function steppedIn(wall: 'login_wall' | 'captcha' | 'warning') {
  if (wall !== 'login_wall') await send({ type: 'linkedInHold', reason: wall });
  await send({ type: 'autoEnd', end: 'stopped', note: WALL_NOTE[wall] });
}

const onJobsHome = (href: string) => /^\/jobs\/?$/.test(new URL(href).pathname) && !linkedInJobUrl(href);
const on404Page = (href: string) => /^\/404(?:\/|$)/.test(new URL(href).pathname);

/** From LinkedIn's jobs page to a list it made for the user. Without one, the search does the next time. */
async function toPicks() {
  banner('Looking at the jobs LinkedIn picked for you…');
  for (let i = 0; i < looks(20) && !pickLists(document).length; i++) await sleep(500);
  await sleep(1000); // the second list
  const urls = pickLists(document);
  await send(urls.length ? { type: 'linkedInPicks', urls } : { type: 'autoEnd', end: 'done', note: 'LinkedIn showed no list of jobs for you.' });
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
    if (wanted && (await worksAlone().catch(() => false))) {
      await passOver(url, runJob({}, (e as Error).message)).catch(() => undefined);
      return;
    }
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

const unfit = (fit: { score: number } | null | undefined) =>
  !fit ? 'We could not read what the job asks for.' : fit.score < GOOD_FIT ? `Fit ${Math.round(fit.score)}%, below ${GOOD_FIT}%.` : 'LinkedIn did not show the company or the title.';

async function look(url: string, wanted: boolean) {
  if (window.__qwikapplyOffered === url) return;
  window.__qwikapplyOffered = url;
  if (!wanted) {
    const { ask } = await send<{ ask: 'fill' | 'choose' | null }>({ type: 'linkedInArrived', url });
    if (ask === 'choose') {
      for (let i = 0; i < looks(20) && !readCards(document).length; i++) await sleep(500);
      if (!(await chooseOnArrival())) return;
    }
    wanted = !!ask;
  }
  const alone = wanted && (await worksAlone());
  const card = () => readCards(document).find((c) => jobUrl(c.id) === url);
  const pass = (why: string, job: { title?: string; company?: string } = {}) =>
    passOver(url, runJob({ title: job.title ?? card()?.title, company: job.company ?? card()?.company }, why));
  if (window.__qwikapplyBanner) banner(READING);
  // The job's own part of the page shows up after the address changes.
  for (let i = 0; i < looks(20); i++) {
    await sleep(500);
    if (linkedInJobUrl(location.href) !== url) return;
    const wall = detectBlocker(document);
    if (wall && alone) return steppedIn(wall);
    if (findModal(document) && alone) return void (await send({ type: 'autoEnd', end: 'stopped', note: 'LinkedIn showed a window over the job.' }));
    if (wall || findModal(document)) return;
    const page = readJobPage(document);
    if (page.kind === 'none') continue;
    const description = readJobDescription(document);
    const read = window.__qwikapplyRead;
    if (i < looks(12) && (!description || (read && read.url !== url && read.text === description))) continue;
    window.__qwikapplyRead = { url, text: description };
    const next = nextJob;
    if (alone && page.kind !== 'ready' && page.kind !== 'external') return pass(page.kind === 'applied' ? 'You have already applied to it.' : 'It takes no applications.');
    if (page.kind === 'applied') return banner('LinkedIn says you have already applied to this job.', next);
    const names = jobNames(page.kind === 'ready' ? page.label : '', document.title);
    const applyUrl = page.kind === 'external' ? companyApplyUrl(page.href) : null;
    const status = await send<EasyApplyStatus>({ type: 'easyStatus', url });
    const autoHere = alone || (status.auto && status.autoNow);
    // Easy Apply being off says nothing about applying on a company's own site.
    if (page.kind === 'ready' && (!status.enabled || !status.available)) {
      if (alone) await send({ type: 'autoEnd', end: 'done', note: status.reason });
      return;
    }
    if (alone && page.kind === 'external' && !applyUrl) return pass('LinkedIn did not show where the company takes applications.', names);
    const place = card()?.location;
    const facts = await send<LinkedInJobFacts>({ type: 'linkedInJob', url, company: names.company ?? card()?.company, ...(applyUrl ? { applyUrl } : {}), ...(place ? { location: place } : {}) });
    // LinkedIn's own lists hold jobs abroad as well. Where the place does not say which country, nobody is there to look.
    if (alone && facts.excluded) return pass('The company is on your list to leave out.', names);
    if (alone && needsVisa(facts, description)) return pass('It is abroad, and nothing shows that the employer sponsors a visa.', names);
    if (alone && card() && facts.home.length && !facts.countries.length) return pass(place ? `We could not tell which country “${place}” is in.` : 'LinkedIn did not show which country it is in.', names);
    const about = jobVerdict(facts, names.title ?? '', description);
    const say = (rest: string) => [about, rest].filter(Boolean).join('\n');
    if (autoHere && applyUrl && !facts.excluded && !needsVisa(facts, description)) {
      const fit = jobFit(facts, names.title ?? '', description);
      const company = names.company ?? card()?.company;
      const against = pageProblem(status, names.title ?? '');
      if (fit && fit.score >= GOOD_FIT && names.title && company && !against) {
        const job = { url, applyUrl, company };
        const kept = { type: 'linkedInKeep' as const, ...job, title: names.title, location: place, score: Math.round(fit.score), reason: fit.reason };
        // A refusal means one of the user's rules is against it, or the company closed the job.
        const refused = await send(facts.canApply ? { type: 'linkedInCompanyApply', ...job, auto: true } : kept).then(
          () => null,
          (e: Error) => e.message,
        );
        if (alone) return pass(refused ?? (facts.canApply ? 'QwikApply applies on the company’s own site.' : 'Saved to your list to finish on the company’s own site.'), names);
        if (!refused) {
          const open = { label: 'Open the form', run: () => void window.open(applyUrl, '_blank', 'noopener') };
          return banner(
            say(facts.canApply ? 'QwikApply is applying on the company’s own site. If it needs an answer from you, it shows up in your Inbox.' : 'Saved to your list to finish on the company’s own site.'),
            ...(facts.canApply ? [next] : [open, next]),
          );
        }
      } else if (alone) {
        return pass(against ?? unfit(fit), names);
      }
    }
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
    if (problem && alone) return status.allowed ? pass(problem, names) : void (await send({ type: 'autoEnd', end: 'done', note: problem }));
    if (problem) {
      const at = status.code === 'too_soon' && status.nextAllowedAt ? new Date(status.nextAllowedAt) : null;
      banner(say(at ? `${problem} ${starts ? 'This form starts by itself' : 'You can fill this one'} at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : problem), next);
      // Offer it again when the pause is over, if the user is still on this job.
      if (at) {
        setTimeout(() => {
          if (linkedInJobUrl(location.href) !== url) return;
          window.__qwikapplyOffered = undefined;
          void offer(url, wanted);
        }, Math.max(0, at.getTime() - Date.now()) + 1000);
      }
      return;
    }
    if (alone) return fit && fit.score >= GOOD_FIT ? fill() : pass(unfit(fit), names);
    if (autoHere && (!facts.excluded && !needsVisa(facts, description)) && (!fit || fit.score >= GOOD_FIT)) return fill();
    if (starts) return fill();
    banner(
      say(`${status.auto ? 'Applying by itself is on, so Submit is pressed for you.' : 'You check the form and press Submit.'} ${status.startedToday} of ${status.dailyLimit} used today.`),
      { label: 'Fill this form', run: fill },
      next,
    );
    return;
  }
  if (alone && linkedInJobUrl(location.href) === url) return pass('LinkedIn did not show the job.');
}

if (window.__qwikapplyMain !== location.href) {
  const mine = location.href;
  window.__qwikapplyMain = mine;
  const stale = () => window.__qwikapplyMain !== mine;
  void (async () => {
    if ((linkedInJobUrl(mine) || (await worksAlone())) && (await updateWaiting(__QWIKAPPLY_BUILD__))) return;
    if (stale()) return;
    if (on404Page(mine) && (await worksAlone().catch(() => false))) {
      if (stale()) return;
      const r = await send<{ recovered: boolean; failedUrl?: string }>({ type: 'linkedIn404' }).catch(() => ({ recovered: false, failedUrl: undefined }));
      if (!r.recovered) {
        banner(`LinkedIn returned 404${r.failedUrl ? ` for ${r.failedUrl}` : ''}. Auto-apply stopped instead of looping.`);
        await send({ type: 'autoEnd', end: 'empty', note: 'LinkedIn said the page does not exist.' }).catch(() => undefined);
      }
      return;
    }
    // LinkedIn draws its menu after the page has loaded.
    let state = signInState(document, mine);
    for (let i = 0; !state && i < 20; i++) {
      await sleep(500);
      if (stale()) return;
      state = signInState(document, location.href, i >= 9);
    }
    if (stale()) return;
    if (state) void send({ type: 'linkedInState', state }).catch(() => undefined);
    const wall = detectBlocker(document) ?? (state === 'signed_out' ? 'login_wall' : null);
    if (wall && (await worksAlone())) return stale() ? undefined : steppedIn(wall);
    if (stale()) return;
    if (state !== 'signed_out' && (await readOwnProfile(steppedIn))) return;
    if (stale()) return;
    if (state !== 'signed_out' && (await reachPeople(steppedIn))) return;
    if (stale()) return;
    if (onJobsHome(location.href) && state !== 'signed_out' && (await worksAlone())) return stale() ? undefined : toPicks();
    const url = linkedInJobUrl(location.href);
    if (url && state !== 'signed_out' && !stale()) await offer(url);
  })().catch(() => {
    if (window.__qwikapplyMain === mine) window.__qwikapplyMain = undefined;
  }); // not linked, or the app is not running: the page stays as it is
}
