/** Where a job is, or for a remote job, where it may be done from. Read from the location, and only then from the post. */
import { countriesIn } from '../modules/matching/places';

export const WORLDWIDE = 'worldwide';

const REMOTE = /\b(?:remote|anywhere|work from home|wfh|home[- ]based)\b/i;
/** Only in a location: in a title, "Distributed Systems" is the subject of the work. A location of just "Global" names no office. */
const REMOTE_PLACE = /\bdistributed\b|^\s*(?:global(?:ly)?|worldwide)\s*$/i;
const NOT_REMOTE = /\b(?:not|no|non)[- ](?:a )?remote\b/i;
const EVERYWHERE = /\b(?:worldwide|global(?:ly)?|anywhere(?! in (?!the world))|international)\b/i;

const LIMITS = [
  /\b(?:must|need to|should|have to|required to)\b[^.\n]{0,30}\b(?:be (?:based|located|resident|residing|living)|reside|live)\b[^.\n]{0,15}\bin\b([^.\n]{2,80})/gi,
  /\b(?:only|exclusively)\b[^.\n]{0,40}\b(?:candidates?|applicants?|people|residents?|hire|hiring)\b[^.\n]{0,40}\b(?:in|from|of)\b([^.\n]{2,80})/gi,
  /\b(?:candidates?|applicants?) (?:must |should )?(?:be )?(?:based|located|residing) in\b([^.\n]{2,80})/gi,
  /\b(?:authori[sz]ed|eligible|right|permitted) to work (?:lawfully |legally |permanently )?in\b([^.\n]{2,60})/gi,
];

/** "This role is remote and can be executed globally", "... from anywhere between the US East Coast and India". */
const ROLE_FROM = /\b(?:role|position|job)\b[^.\n]{0,60}\bcan be (?:executed|performed|done|carried out)\b([^.\n]{2,160})/i;

function openTo(description: string): string[] {
  // What follows ", with" or ", however" is about time zones and offices.
  const where = ROLE_FROM.exec(description)?.[1].split(/, (?:with|however|but|though)\b/i)[0].trim() ?? '';
  if (/^(?:globally|worldwide|from anywhere(?: in the world)?)$/i.test(where)) return [WORLDWIDE];
  const area = /^(?:from )?anywhere (?:in|between|within|across)\b(.+)/i.exec(where);
  return area ? [...countriesIn(area[1])] : [];
}

/** Goes by the words only: some boards also flag office jobs as remote. */
export function isRemote(job: { title: string; location?: string | null }): boolean {
  const text = `${job.title}\n${job.location ?? ''}`;
  return (REMOTE.test(text) || REMOTE_PLACE.test(job.location ?? '')) && !NOT_REMOTE.test(text);
}

/**
 * `remoteFrom`: what the board's other fields say, used only when the location names no country and the post does not limit it.
 * Country names from places.ts, or ["worldwide"]. Empty means the post does not say.
 */
export function reach(job: { title: string; location?: string | null; description?: string | null; remoteFrom?: string[] }): string[] {
  const location = job.location ?? '';
  const named = countriesIn(location);
  if (named.size) return [...named];
  if (!isRemote(job)) return [];
  const limited = new Set<string>();
  for (const re of LIMITS) for (const m of (job.description ?? '').matchAll(re)) countriesIn(m[1]).forEach((c) => limited.add(c));
  if (limited.size) return [...limited];
  if (EVERYWHERE.test(location)) return [WORLDWIDE];
  const open = openTo(job.description ?? '');
  if (open.includes(WORLDWIDE)) return open;
  return [...new Set([...open, ...(job.remoteFrom ?? []).flatMap((p) => [...countriesIn(p)])])];
}
