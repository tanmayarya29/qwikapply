import type { Prisma } from '@prisma/client';
import { WORLDWIDE } from '../../common/remote-reach';
import { type SponsorRecord, SPONSOR_COUNTRIES, SPONSOR_LISTS } from '../sponsors/sponsor-lists';

interface JobFacts {
  sponsorship: string | null;
  sponsorshipQuote: string | null;
  remote: boolean;
  countries: string[];
  company: { sponsorRecords: unknown };
}

const label = (country: string) => country.replace(/\b\w/g, (c) => c.toUpperCase());

/** A visa is offered by the post, or likely by an official list. Never when the post rules it out. Same rule as visaPossible() in matching. */
export function sponsored(): Prisma.JobListingWhereInput[] {
  return [
    { sponsorship: 'offered' },
    ...SPONSOR_COUNTRIES.map((c) => ({
      // Spelled out because NOT 'unlikely' would also drop posts that say nothing (null).
      OR: [{ sponsorship: null }, { sponsorship: 'relocation' }],
      countries: { has: c },
      company: { sponsorCountries: { has: c } },
    })),
  ];
}

/** `home`: the user's own country, or empty when their profile has none. */
export function visaWhere(want: 'stated' | 'likely', home: string[]): Prisma.JobListingWhereInput {
  const abroad: Prisma.JobListingWhereInput = { NOT: { countries: { hasSome: [...home, WORLDWIDE] } } };
  return want === 'stated' ? { ...abroad, sponsorship: 'offered' } : { ...abroad, OR: sponsored() };
}

export function remoteWhere(home: string[]): Prisma.JobListingWhereInput {
  return { remote: true, countries: { hasSome: [...home, WORLDWIDE] } };
}

/** What we know about a visa for this job, or null: nothing is known, or the job is in the user's own country. */
export function toVisa(job: JobFacts, home: string[]) {
  if (job.countries.includes(WORLDWIDE) || job.countries.some((c) => home.includes(c))) return null;
  const record = job.sponsorship === 'unlikely' ? undefined : (job.company.sponsorRecords as SponsorRecord[] | null)?.find((r) => job.countries.includes(r.country));
  const says = job.sponsorship as 'offered' | 'relocation' | 'unlikely' | null;
  if (!says && !record) return null;
  return {
    status: says === 'offered' || says === 'unlikely' ? says : record ? ('likely' as const) : ('relocation' as const),
    quote: job.sponsorshipQuote,
    employer: record?.employer ?? null,
    source: record ? SPONSOR_LISTS[record.country].name : null,
    sourceUrl: record ? SPONSOR_LISTS[record.country].page : null,
  };
}

export function toRemote(job: JobFacts, home: string[]) {
  if (!job.remote) return null;
  const anywhere = job.countries.includes(WORLDWIDE);
  return {
    openToYou: anywhere ? true : job.countries.length && home.length ? job.countries.some((c) => home.includes(c)) : null,
    places: job.countries.map(label),
  };
}
