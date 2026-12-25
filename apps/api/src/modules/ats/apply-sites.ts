import type { AtsId } from './ats.types';

/**
 * Application pages where QwikApply may press the site's own Submit button: the extension after the user has checked the form and
 * asked for it, and autopilot within the user's own settings. Anywhere else we fill only. A site goes on this list only after its terms were read.
 *
 * Read 2026-12-24: the published terms of Lever, Ashby and Workable bind employers and say nothing about how a candidate
 * fills or sends a form; for Greenhouse no terms for people applying without an account were found (accounts on
 * my.greenhouse.io do ban bots, so that host is not here). Not legal advice; read again before launch.
 */
const SUBMIT_HOSTS: Record<string, AtsId> = {
  'jobs.lever.co': 'lever',
  'jobs.ashbyhq.com': 'ashby',
  'apply.workable.com': 'workable',
  'boards.greenhouse.io': 'greenhouse',
  'job-boards.greenhouse.io': 'greenhouse',
};

export function maySubmitOn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && Object.hasOwn(SUBMIT_HOSTS, u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Sites whose terms rule out tools like ours, so we do not even fill there. Read 2026-12-24 and 25: Instahyre ("access,
 * navigate, ... or otherwise extract in any manner"), Naukri (no access "except through the interfaces expressly
 * provided") and Naukrigulf (names browser extensions). Foundit's terms say nothing about filling a form for yourself.
 */
const NO_TOOL_HOSTS = ['instahyre.com', 'naukri.com', 'naukrigulf.com'];

export function noToolsOn(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return NO_TOOL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}
