import { WORLDWIDE } from '../../common/remote-reach';

interface Placed {
  countries?: string[] | null;
  sponsorship?: string | null;
  company?: { sponsorCountries?: string[] } | null;
}

export const isHome = (job: Placed, home: string[]) => !!job.countries?.some((c) => home.includes(c));

/**
 * Where the user has the best chance, lowest first: 0 their own country, 1 remote from anywhere, 2 abroad and the post
 * offers a visa, 3 abroad and an official list names the employer, 4 the rest. Always 0 when their profile has no country.
 */
export function placeRank(job: Placed, home: string[]): number {
  if (!home.length || isHome(job, home)) return 0;
  const countries = job.countries ?? [];
  if (countries.includes(WORLDWIDE)) return 1;
  if (job.sponsorship === 'offered') return 2;
  return job.sponsorship !== 'unlikely' && countries.some((c) => job.company?.sponsorCountries?.includes(c)) ? 3 : 4;
}

/** Best place first, best score first within each. */
export const byPlaceThenScore =
  (home: string[]) =>
  (a: { matchScore: number | null; job: Placed }, b: { matchScore: number | null; job: Placed }): number =>
    placeRank(a.job, home) - placeRank(b.job, home) || (b.matchScore ?? 0) - (a.matchScore ?? 0);
