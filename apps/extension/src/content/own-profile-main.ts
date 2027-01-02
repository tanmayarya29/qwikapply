/** The extension's own tab, when its task is to read the user's own profile. It changes nothing there. */
import { looks } from '../shared/wait';
import { banner } from './banner';
import { detectBlocker } from './easy-apply';
import { send, sleep } from './next-job';
import { allSkills, onStep, profileText, type ProfileStep } from './own-profile';

declare global {
  interface Window {
    __qwikapplyProfile?: ProfileStep;
  }
}

/** True when this tab has that task, so nothing else here should act on the page. */
export async function readOwnProfile(steppedIn: (wall: 'login_wall' | 'captcha' | 'warning') => Promise<void>): Promise<boolean> {
  const { step } = await send<{ step: ProfileStep | null }>({ type: 'profileStep' });
  if (!step) return false;
  if (window.__qwikapplyProfile === step || !onStep(location.href, step)) return true;
  window.__qwikapplyProfile = step;
  banner('Reading your profile for the check in QwikApply…');
  const shown = () => document.querySelector('main')?.innerText ?? '';
  let text = '';
  // It is drawn in parts: wait until it has some, and stops growing.
  for (let i = 0; i < looks(24); i++) {
    await sleep(1000);
    const wall = detectBlocker(document);
    if (wall) {
      await steppedIn(wall);
      return true;
    }
    const now = profileText(shown(), step);
    if (i >= 3 && now.length > 20 && now === text) break;
    text = now;
  }
  const list = step === 'skills' ? await allSkills(document, sleep) : undefined;
  await send({ type: 'profilePart', step, text, ...list });
  return true;
}
