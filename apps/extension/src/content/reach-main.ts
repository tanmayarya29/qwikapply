/** The extension's own tab, when its task is to write to someone rather than to apply. */
import { looks } from '../shared/wait';
import type { ReachPerson, ReachRunState } from '../shared/types';
import { banner } from './banner';
import { detectBlocker } from './easy-apply';
import { send, sleep } from './next-job';
import { buttonsShown, choose, composeUrl, inviteUrl, listShown, nobodyFound, onInvitePage, onMessaging, onProfile, readPeople, sendInvitation, sendMessage } from './reach';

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
  const { task, claim, plain, person = task?.person } = await send<ReachRunState>({ type: 'reachTask' });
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

  // A message goes from the person's profile to LinkedIn's page for writing it.
  if (person) {
    await writeTo(person, steppedIn);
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
  // Who can only be followed shows by the button. In a tab nobody looks at it never comes, so there is no use in waiting.
  for (let i = 0; i < 20 && !document.hidden && !buttonsShown(document); i++) await sleep(500);
  await sleep(1500); // the rest of the list
  const stop = wall();
  if (stop) {
    await steppedIn(stop);
    return true;
  }
  // Neither people nor "no results": the page is not as expected, so nothing is concluded from it.
  if (!listShown(document) && !nobodyFound(document)) {
    await end('empty', 'LinkedIn did not show its people search.');
    return true;
  }
  const other = task.orRequest;
  const known = choose(readPeople(document, task.kind), task.company, task.skip);
  const found = known ?? (other ? choose(readPeople(document, 'request'), task.company, other.skip) : null);
  const kind = known ? task.kind : 'request';
  if (!found) {
    await send({ type: 'reachNone' });
    await end('done');
    return true;
  }
  const { name, profileUrl } = found;
  const target = kind === 'request' ? inviteUrl(profileUrl) : profileUrl;
  if (!target) {
    await end('empty');
    return true;
  }
  try {
    await send(kind === 'request' ? { type: 'reachClaim', kind, profileUrl, name } : { type: 'reachPerson', person: { profileUrl, name } });
    location.assign(target);
  } catch {
    await end('empty'); // the limit was reached meanwhile, or the app does not answer
  }
  return true;
}

/** The profile first, then the page its "Message" link leads to. */
async function writeTo(person: ReachPerson, steppedIn: (wall: 'login_wall' | 'captcha' | 'warning') => Promise<void>): Promise<void> {
  const { name } = person;
  let taken = false;
  const take = async () => {
    const { text } = await send<{ text: string }>({ type: 'reachClaim', kind: 'message', ...person });
    taken = true;
    return text;
  };
  banner(`Asking ${name} for a referral…`);
  try {
    if (onProfile(location.href)) {
      let link: string | null = null;
      for (let i = 0; i < looks(20) && !link; i++) {
        const wall = detectBlocker(document);
        if (wall) return await steppedIn(wall);
        link = composeUrl(document);
        if (!link) await sleep(500);
      }
      if (link) return location.assign(link);
    }
    const outcome = onMessaging(location.href) ? await sendMessage(document, name, take, sleep) : 'skipped';
    const wall = detectBlocker(document);
    if (wall && !taken) return await steppedIn(wall);
    // Noted for this person as well, or the next run would come back to them for ever.
    if (!taken) await take();
    await report(outcome);
    if (wall) await steppedIn(wall);
    else await end(outcome === 'skipped' ? 'empty' : 'done');
  } catch {
    await end('empty'); // the limit was reached meanwhile, or the app does not answer
  }
}
