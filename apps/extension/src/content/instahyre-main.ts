/**
 * Runs on Instahyre pages once the user connected Instahyre in the popup. It tells QwikApply whether they are signed in.
 * In the one tab the extension opened for it, and only for a user who turned that on, it also looks for a job that fits
 * and applies. Which job fits is worked out here: job descriptions are sent nowhere.
 */
import type { SiteFacts, SiteRequest } from '../shared/sites';
import type { AnswerResult } from '../shared/types';
import { banner } from './banner';
import { readOwnProfile, signedIn, siteWall } from './instahyre';
import { workInstahyre } from './instahyre-flow';
import { send, sleep } from './next-job';

declare global {
  interface Window {
    __qwikapplySite?: boolean;
  }
}

const ask = <T>(req: SiteRequest) => send<T>(req);

async function readProfile() {
  banner('Reading your profile for the check. Nothing is changed.');
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const wall = siteWall(document);
    if (wall) {
      if (wall !== 'login_wall') await ask({ type: 'siteHold', reason: wall });
      break;
    }
    const mine = readOwnProfile(document);
    if (!mine) continue;
    await ask({ type: 'siteProfile', ...mine });
    return void (await ask({ type: 'siteEnd', end: 'done' }));
  }
  await ask({ type: 'siteEnd', end: 'stopped' });
}

async function main() {
  let state = signedIn(document, location.pathname);
  for (let i = 0; state === null && i < 20; i++) {
    await sleep(500);
    state = signedIn(document, location.pathname);
  }
  if (state !== null) await ask({ type: 'siteState', signedIn: state });
  const task = await ask<{ profile: true } | { profile?: undefined; facts: SiteFacts; seen: string[] } | null>({ type: 'siteTask' });
  if (!task) return;
  if (!state) {
    if (state === null) {
      if (siteWall(document) === 'captcha') {
        await ask({ type: 'siteHold', reason: 'captcha' });
        return void (await ask({ type: 'siteEnd', end: 'stopped' }));
      }
      // Transient load/selector miss retries in 10 minutes instead of a 3-hour lockout.
      return void (await ask({ type: 'siteEnd', end: 'empty' }));
    }
    return void (await ask({ type: 'siteEnd', end: 'stopped' }));
  }
  if (task.profile) return readProfile().catch(() => void ask({ type: 'siteEnd', end: 'empty' }));
  try {
    const end = await workInstahyre(document, {
      ...task,
      sleep,
      say: (text) => banner(`${text}\nClose this tab to stop.`),
      saw: (key) => ask({ type: 'siteSeen', key }),
      jobUrl: async () => (await ask<{ url: string | null }>({ type: 'siteJobUrl' })).url,
      listed: async () => (await ask<{ urls: (string | null)[] }>({ type: 'siteListed' })).urls,
      start: async (job) => (await ask<{ applicationId: string }>({ type: 'siteStart', ...job })).applicationId,
      allowed: async () => !!(await ask<SiteFacts>({ type: 'siteFacts' })).sites.find((s) => s.site === 'instahyre')?.allowed,
      submit: (applicationId) => ask({ type: 'siteSubmit', applicationId }),
      report: (applicationId, result) => ask({ type: 'siteResult', applicationId, result }),
      answers: async (fields) => (await send<{ answers: AnswerResult[] }>({ type: 'answers', url: location.href.split(/[?#]/)[0], fields })).answers,
    });
    if (typeof end === 'string') return void (await ask({ type: 'siteEnd', end }));
    if (end.wall !== 'login_wall' && !end.reported) await ask({ type: 'siteHold', reason: end.wall });
    banner('Instahyre asks for something only you can do, so QwikApply stopped here.');
    await ask({ type: 'siteEnd', end: 'stopped' });
  } catch (e) {
    banner(`QwikApply paused briefly: ${(e as Error).message}`);
    // Transient errors retry in 10 minutes instead of triggering a 3-hour site-wall lockout.
    await ask({ type: 'siteEnd', end: 'empty' });
  }
}

// Injected again when the page's address changes: one at a time.
if (!window.__qwikapplySite) {
  window.__qwikapplySite = true;
  main().catch(() => undefined); // not linked, or the app is not running: the page stays as it is
}
