/** Where a job is, or for a remote job, where it may be done from. Read from the location, and only then from the post. */
import { countriesIn } from '../modules/matching/places';

export const WORLDWIDE = 'worldwide';

const REMOTE = /\b(?:remote|anywhere|distributed|work from home|wfh|home[- ]based)\b/i;
const NOT_REMOTE = /\b(?:not|no|non)[- ](?:a )?remote\b/i;
const EVERYWHERE = /\b(?:worldwide|global(?:ly)?|anywhere(?! in (?!the world))|international)\b/i;

const LIMITS = [
  /\b(?:must|need to|should|have to|required to)\b[^.\n]{0,30}\b(?:be (?:based|located|resident|residing|living)|reside|live)\b[^.\n]{0,15}\bin\b([^.\n]{2,80})/gi,
  /\b(?:only|exclusively)\b[^.\n]{0,40}\b(?:candidates?|applicants?|people|residents?|hire|hiring)\b[^.\n]{0,40}\b(?:in|from|of)\b([^.\n]{2,80})/gi,
  /\b(?:candidates?|applicants?) (?:must |should )?(?:be )?(?:based|located|residing) in\b([^.\n]{2,80})/gi,
  /\b(?:authori[sz]ed|eligible|right|permitted) to work (?:lawfully |legally |permanently )?in\b([^.\n]{2,60})/gi,
];

/** Goes by the words only: some boards also flag office jobs as remote. */
export function isRemote(job: { title: string; location?: string | null }): boolean {
  const text = `${job.title}\n${job.location ?? ''}`;
  return REMOTE.test(text) && !NOT_REMOTE.test(text);
}

/** Country names from places.ts, or ["worldwide"]. Empty means the post does not say. */
export function reach(job: { title: string; location?: string | null; description?: string | null }): string[] {
  const location = job.location ?? '';
  const named = countriesIn(location);
  if (named.size) return [...named];
  if (!isRemote(job)) return [];
  const limited = new Set<string>();
  for (const re of LIMITS) for (const m of (job.description ?? '').matchAll(re)) countriesIn(m[1]).forEach((c) => limited.add(c));
  if (limited.size) return [...limited];
  return EVERYWHERE.test(location) ? [WORLDWIDE] : [];
}
