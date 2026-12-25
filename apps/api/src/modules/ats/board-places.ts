/**
 * Some boards leave the location line empty of any place ("N/A", "Hybrid", "Remote") and give the place in other
 * fields. These read it from there. Nothing is inferred: a job whose board names no country keeps its location as it is.
 */
import { isRemote } from '../../common/remote-reach';
import { countriesIn, namesCountryOrRegion } from '../matching/places';

const WORK_MODE = /^(?:hybrid|in[- ]office|on[- ]?site)$/i;
const NO_PLACE = /^(?:n\/?a|location|headquarters?|hq|office|multiple locations|various)?$/i;
const ANYWHERE = /\b(?:global|worldwide|international|anywhere)\b/i;

const known = (places: (string | null | undefined)[]) => {
  const named = places.map((p) => (p ?? '').replace(/\s+locations?$/i, '').replace(/united states of america/i, 'United States').trim());
  return [...new Set(named.filter((p) => countriesIn(p).size))];
};

/**
 * The location line, completed when it names no country.
 * `places`: used when the line names no place at all. `country`: the country of the job's own address, added to a town we don't know.
 */
export function placeOf(line: string | undefined, places: (string | null | undefined)[], country?: string): string | undefined {
  const text = (line ?? '').trim();
  if (countriesIn(text).size || isRemote({ title: '', location: text }) || ANYWHERE.test(text)) return line;
  const parts = text.split(/\s*[;|]\s*/);
  if (parts.every((p) => WORK_MODE.test(p) || NO_PLACE.test(p))) {
    const at = known(places);
    return at.length ? [...parts.filter((p) => WORK_MODE.test(p)), at.join('; ')].join(', ') : line;
  }
  const [named] = known([country]);
  return named ? `${text}, ${named}` : line;
}

interface Office {
  name?: string | null;
  location?: string | null;
}

/** Greenhouse: a "Job Posting Location" field where the company has one, or else the offices the job is filed under. */
export function greenhousePlaces(job: { offices?: Office[] | null; metadata?: { name?: string; value?: unknown }[] | null }) {
  const field = job.metadata?.find((m) => /^job (?:posting )?location$/i.test(m.name ?? ''))?.value;
  const stated = known((Array.isArray(field) ? field : [field]).filter((v): v is string => typeof v === 'string'));
  const offices = job.offices ?? [];
  return {
    // Without "Remote": that is the office's name, not a promise about this job.
    places: known((stated.length ? stated : offices.map((o) => (countriesIn(o.name ?? '').size ? o.name : o.location))).map((p) => p?.replace(/\s*-?\s*\bremote\b\s*-?\s*/i, ' '))),
    // For a remote job a city office is only where the team sits. An office named after a country or "Remote - US" says who may apply.
    remoteFrom: stated.length ? stated : known(offices.map((o) => o.name)).filter((n) => namesCountryOrRegion(n) || isRemote({ title: '', location: n })),
  };
}

interface AshbyPlace {
  location?: string;
  address?: { postalAddress?: { addressCountry?: string } | null } | null;
}

/** Ashby: the job's own address and the further locations it is posted for. */
export function ashbyPlaces(job: AshbyPlace & { secondaryLocations?: AshbyPlace[] | null }) {
  const country = job.address?.postalAddress?.addressCountry;
  const others = known((job.secondaryLocations ?? []).map((s) => (countriesIn(s.location ?? '').size ? s.location : s.address?.postalAddress?.addressCountry)));
  return {
    country,
    places: known([country, ...others]),
    // On its own, the address of a remote job is often just the head office.
    remoteFrom: others.length ? known([country, ...others]) : [],
  };
}
