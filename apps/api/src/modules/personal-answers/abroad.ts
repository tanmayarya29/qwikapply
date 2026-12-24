import { WORLDWIDE, reach } from '../../common/remote-reach';
import { readSponsorship } from '../../common/sponsorship';
import { workRight, type SavedPersonal } from './personal-answers';

export interface PlacedJob {
  title: string;
  location?: string | null;
  description?: string | null;
  countries?: string[];
  sponsorship?: string | null;
  company?: { sponsorCountries?: string[] } | null;
}

/**
 * The user said they need sponsorship to work where this job is, and nothing shows the employer gives it: neither the
 * post nor an official sponsor list for that country. Autopilot leaves such jobs alone; the user can still apply.
 */
export function lacksSponsorship(job: PlacedJob, saved: SavedPersonal): boolean {
  const countries = job.countries?.length ? job.countries : reach(job);
  if (!countries.length || countries.includes(WORLDWIDE)) return false;
  const rights = countries.map((c) => workRight(saved, c));
  if (rights.some((r) => !r || !r.sponsorship)) return false;
  // Jobs saved before posts were read for this have nothing stored yet.
  const says = job.sponsorship ?? readSponsorship(job.description, new Set(countries))?.says ?? null;
  if (says === 'unlikely') return true;
  return says !== 'offered' && !countries.some((c) => job.company?.sponsorCountries?.includes(c));
}
