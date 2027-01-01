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

/** Where the form of a posting is, for the sites above: a job page often shows it only after another press. */
export function formUrlOf(job: { url: string; platform: string; externalId?: string | null; boardToken?: string | null }): string | null {
  const [board, id] = [job.boardToken, job.externalId].map((v) => (v ? encodeURIComponent(v) : ''));
  const made: Partial<Record<string, string>> = board && id ? {
    lever: `https://jobs.lever.co/${board}/${id}/apply`,
    ashby: `https://jobs.ashbyhq.com/${board}/${id}/application`,
    workable: `https://apply.workable.com/${board}/j/${id}/apply/`,
    greenhouse: `https://job-boards.greenhouse.io/embed/job_app?for=${board}&token=${id}`,
  } : {};
  if (/^https:\/\/[^/]+\.eu\./i.test(job.url)) return null;
  const url = made[job.platform] ?? job.url;
  return maySubmitOn(url) ? url : null;
}

/** A posting's address without what only says where the visitor came from, so that one job keeps one address. */
export function withoutTracking(url: string): string {
  const u = new URL(url);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|gh_src$|lever-|source$|src$|ref$|refId$|trk$|trackingId$|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
  if (maySubmitOn(url)) u.pathname = u.pathname.replace(/\/(apply|application)\/?$/i, '');
  return u.toString();
}
