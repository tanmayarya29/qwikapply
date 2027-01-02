/** The extension's own tab, when its task is to write to someone rather than to apply. */
import { looks } from '../shared/wait';
import type { ReachRunState } from '../shared/types';
import { banner } from './banner';
import { detectBlocker } from './easy-apply';
import { send, sleep } from './next-job';
import { buttonsShown, choose, inviteUrl, listShown, nobodyFound, onInvitePage, readPeople, sendInvitation, sendMessage } from './reach';

declare global {
  interface Window {
    __qwikapplyReach?: boolean;
  }
}

const end = (how: 'done' | 'empty' | 'stopped', note?: string) => send({ type: 'autoEnd', end: how, note });
const report = (outcome: 'sent' | 'unconfirmed' | 'skipped') => send({ type: 'reachResult', outcome });

/** True when this tab has such a task, so nothing else here should act on the page. */
export async function reachPeople(steppedIn: (wall: 'login_wall' | 'captcha' | 'warning') => Promise<void>): Promise<boolean> {
  if (window.__qwikapplyReach) return true;
  const { task, claim, plain } = await send<ReachRunState>({ type: 'reachTask' });
  if (!task) return false;
  window.__qwikapplyReach = true;
  const wall = () => detectBlocker(document);

  if (onInvitePage(location.href)) {
    if (!claim) {
      await end('done');
      return true;
    }
    banner(`Sending ${claim.name} a connection request…`);
    const outcome = await sendInvitation(document, claim.name, plain ? null : claim.text, sleep);
    if (outcome === 'no_note') {
      await send({ type: 'reachPlain' });
      location.reload();
      return true;
    }
    await report(outcome);
    const stop = wall();
    if (stop) await steppedIn(stop);
    else await end(outcome === 'skipped' ? 'empty' : 'done');
    return true;
  }
  // The page was loaded again after the attempt was taken: whether it went out is not known, so it is not repeated.
  if (claim) {
    await end('done');
    return true;
  }

  banner(task.kind === 'message' ? `Looking for people you know at ${task.company}…` : `Looking for someone at ${task.company}…`);
  for (let i = 0; i < looks(30) && !listShown(document) && !nobodyFound(document); i++) {
    const stop = wall();
    if (stop) {
      await steppedIn(stop);
      return true;
    }
    await sleep(500);
  }
  for (let i = 0; i < looks(20) && !buttonsShown(document, 'all'); i++) await sleep(500);
  await sleep(1500); // the rest of the list
  const stop = wall();
  if (stop) {
    await steppedIn(stop);
    return true;
  }
  // Neither people nor "no results", or nothing to press beside anyone: the page is not as expected, so nothing is concluded from it.
  if (!nobodyFound(document) && !(listShown(document) && buttonsShown(document, 'some'))) {
    await end('empty', 'LinkedIn did not show its people search.');
    return true;
  }
  const person = choose(readPeople(document, task.kind), task.company, task.skip);
  if (!person) {
    await send({ type: 'reachNone' });
    await end('done');
    return true;
  }
  const take = async () => (await send<{ text: string }>({ type: 'reachClaim', profileUrl: person.profileUrl, name: person.name })).text;
  try {
    if (task.kind === 'request') {
      const target = inviteUrl(person.profileUrl);
      if (!target) {
        await end('empty');
        return true;
      }
      await take();
      location.assign(target);
      return true;
    }
    banner(`Asking ${person.name} for a referral…`);
    const outcome = await sendMessage(document, person, take, sleep);
    await report(outcome);
    const after = wall();
    if (after) await steppedIn(after);
    else await end(outcome === 'skipped' ? 'empty' : 'done');
  } catch {
    await end('empty'); // the limit was reached meanwhile, or the app does not answer
  }
  return true;
}
