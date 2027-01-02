import * as cheerio from 'cheerio';
import { atsFetchJson, atsFetchText } from '../ats/ats-http';
import { formatPay, type PayRange } from '../ats/pay-range';

export type FeedSource =
  | 'himalayas'
  | 'jobicy'
  | 'remoteok'
  | 'platsbanken'
  | 'remotive'
  | 'weworkremotely'
  | 'arbeitnow'
  | 'recruitee'
  | 'personio'
  | 'usajobs'
  | 'adzuna'
  | 'themuse';

export interface FeedJob {
  source: FeedSource;
  externalId: string;
  title: string;
  /** The feed's own page for the job, where the user applies. */
  url: string;
  companyName: string;
  location: string;
  descriptionHtml: string;
  salary?: string;
  jobType?: string;
  postedAt?: Date;
}

interface HimalayasJob {
  guid: string;
  title: string;
  companyName: string;
  applicationLink: string;
  locationRestrictions?: string[] | null;
  description?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  salaryPeriod?: string;
  employmentType?: string;
  expiryDate?: number;
}

interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobGeo?: string;
  jobType?: string[];
  jobDescription?: string;
  pubDate?: string;
  expiryDate?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: string;
}

/** An unknown period, like Himalayas' "fortnightly", is left off rather than guessed. */
const PERIODS: Record<string, PayRange['period']> = {
  annual: 'year', yearly: 'year', monthly: 'month', weekly: 'week', daily: 'day', hourly: 'hour',
};

const validDate = (d: Date) => (Number.isNaN(d.getTime()) ? undefined : d);
const onHost = (url: string, host: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === host;
  } catch {
    return false;
  }
};
const place = (names: string[]) => (names.length ? `Remote, ${names.join(', ')}` : 'Remote, Worldwide');

export function mapHimalayas(j: HimalayasJob, now = Date.now()): FeedJob | null {
  if (!j.guid || !j.title || !j.companyName || !onHost(j.applicationLink, 'himalayas.app')) return null;
  if (j.expiryDate && j.expiryDate * 1000 <= now) return null;
  return {
    source: 'himalayas',
    externalId: j.guid,
    title: j.title,
    url: j.applicationLink,
    companyName: j.companyName,
    location: place(j.locationRestrictions ?? []),
    descriptionHtml: j.description ?? '',
    salary: formatPay([{ min: j.minSalary, max: j.maxSalary, currency: j.currency, period: PERIODS[j.salaryPeriod ?? ''] }]),
    jobType: j.employmentType,
    // No postedAt: Himalayas only gives the last update, and calling that the posting date would make old jobs look new.
  };
}

export function mapJobicy(j: JobicyJob, now = Date.now()): FeedJob | null {
  if (!j.id || !j.jobTitle || !j.companyName || !onHost(j.url, 'jobicy.com')) return null;
  if (j.expiryDate && new Date(j.expiryDate).getTime() <= now) return null;
  const geo = (j.jobGeo ?? '').split(',').map((s) => s.trim()).filter((s) => s && !/^anywhere$/i.test(s));
  return {
    source: 'jobicy',
    externalId: String(j.id),
    title: j.jobTitle,
    url: j.url,
    companyName: j.companyName,
    location: place(geo),
    descriptionHtml: j.jobDescription ?? '',
    salary: formatPay([{ min: j.salaryMin, max: j.salaryMax, currency: j.salaryCurrency, period: PERIODS[j.salaryPeriod ?? ''] }]),
    jobType: j.jobType?.join(', '),
    postedAt: j.pubDate ? validDate(new Date(j.pubDate)) : undefined,
  };
}

interface RemoteOkJob {
  id?: string;
  position?: string;
  company?: string;
  url?: string;
  location?: string;
  description?: string;
  date?: string;
}

/** Pay is left out: Remote OK does not say which figures are the employer's own. */
export function mapRemoteOk(j: RemoteOkJob): FeedJob | null {
  // Their links say remoteOK.com; the host is compared in lower case.
  if (!j.id || !j.position || !j.company || !j.url || !onHost(j.url, 'remoteok.com')) return null;
  const where = (j.location ?? '').replace(/\bonly\b/gi, '').trim();
  return {
    source: 'remoteok',
    externalId: j.id,
    title: j.position,
    url: j.url,
    companyName: j.company,
    // An empty location is not a promise that anyone may apply.
    location: !where ? 'Remote' : /\bremote\b/i.test(where) ? where : `Remote, ${where}`,
    descriptionHtml: j.description ?? '',
    postedAt: j.date ? validDate(new Date(j.date)) : undefined,
  };
}

interface PlatsbankenJob {
  id: string;
  webpage_url?: string;
  headline?: string;
  employer?: { name?: string | null; workplace?: string | null };
  workplace_address?: { city?: string | null; municipality?: string | null };
  description?: { text?: string | null; text_formatted?: string | null };
  application_deadline?: string | null;
  publication_date?: string | null;
  removed?: boolean;
}

/** Most Swedish ads are in Swedish. Common words tell the two apart: "och" and "att" never appear in English. */
const isEnglish = (text: string) =>
  (text.match(/\b(?:the|and|with|you|for|our)\b/gi)?.length ?? 0) > 5 * (text.match(/(?<!\p{L})(?:och|att|som|för|är|vi)(?!\p{L})/giu)?.length ?? 0) + 5;

export function mapPlatsbanken(j: PlatsbankenJob, now = Date.now()): FeedJob | null {
  const name = j.employer?.name || j.employer?.workplace;
  const text = j.description?.text ?? '';
  if (!j.id || !j.headline || !name || j.removed || !j.webpage_url || !onHost(j.webpage_url, 'arbetsformedlingen.se') || !isEnglish(text)) return null;
  if (j.application_deadline && new Date(j.application_deadline).getTime() <= now) return null;
  const town = j.workplace_address?.city || j.workplace_address?.municipality;
  return {
    source: 'platsbanken',
    externalId: j.id,
    title: j.headline.replace(/\s+/g, ' ').trim(),
    url: j.webpage_url,
    companyName: name,
    location: town ? `${town}, Sweden` : 'Sweden',
    descriptionHtml: j.description?.text_formatted || text,
    postedAt: j.publication_date ? validDate(new Date(j.publication_date)) : undefined,
  };
}

/** Himalayas searches, newest first. Most pages go to jobs open to India or to anyone. */
const HIMALAYAS_SEARCHES: [where: string, pages: number][] = [
  ['country=India', 12], ['worldwide=true', 12],
  ...[
    'country=United%20Arab%20Emirates', 'country=Saudi%20Arabia', 'country=Singapore', 'country=Germany',
    'country=United%20Kingdom', 'country=Netherlands', 'country=United%20States',
  ].map((where): [string, number] => [where, 3]),
];
const JOBICY_PAGES = 5;

/** `pause` runs between requests. The generators stop at the first failed request; what they already gave is kept. */
export async function* readHimalayas(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  for (const [where, pages] of HIMALAYAS_SEARCHES) {
    for (let page = 1; page <= pages; page++) {
      const url = `https://himalayas.app/jobs/api/search?q=software%20engineer&${where}&ai_training=hide&sort=recent&page=${page}`;
      const jobs = (await atsFetchJson<{ jobs?: HimalayasJob[] }>(url)).jobs ?? [];
      if (!jobs.length) break;
      yield jobs.map((j) => mapHimalayas(j)).filter((j): j is FeedJob => j !== null);
      await pause();
    }
  }
}

export async function* readJobicy(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  let cursor = '';
  for (let page = 0; page < JOBICY_PAGES; page++) {
    const url = `https://jobicy.com/api/jobs?count=100&industry=engineering${cursor && `&cursor=${encodeURIComponent(cursor)}`}`;
    const data = await atsFetchJson<{ jobs?: JobicyJob[]; hasMore?: boolean; nextCursor?: string | null }>(url);
    yield (data.jobs ?? []).map((j) => mapJobicy(j)).filter((j): j is FeedJob => j !== null);
    if (!data.hasMore || !data.nextCursor) return;
    cursor = data.nextCursor;
    await pause();
  }
}

/** One list of the latest 100 jobs. Its first entry is the terms, which mapRemoteOk drops because it has no id. */
export async function* readRemoteOk(): AsyncGenerator<FeedJob[]> {
  const jobs = await atsFetchJson<RemoteOkJob[]>('https://remoteok.com/api');
  yield jobs.map(mapRemoteOk).filter((j): j is FeedJob => j !== null);
}

/** Every open Data/IT ad at the Swedish employment service. The API does not go past the first 2,100. */
const PLATSBANKEN = 'https://jobsearch.api.jobtechdev.se/search?occupation-field=apaJ_2ja_LuF&sort=pubdate-desc&limit=100';
const PLATSBANKEN_PAGES = 21;

export async function* readPlatsbanken(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  for (let page = 0; page < PLATSBANKEN_PAGES; page++) {
    const jobs = (await atsFetchJson<{ hits?: PlatsbankenJob[] }>(`${PLATSBANKEN}&offset=${page * 100}`)).hits ?? [];
    yield jobs.map((j) => mapPlatsbanken(j)).filter((j): j is FeedJob => j !== null);
    if (jobs.length < 100) return;
    await pause();
  }
}

/** Splits stored Jobicy ids into open and closed. Ids Jobicy calls unknown are in neither list. At most 100 ids a call. */
export async function jobicyStatus(ids: string[]): Promise<{ open: string[]; closed: string[] }> {
  const data = await atsFetchJson<{ jobs?: { id: number; status: string }[] }>(`https://jobicy.com/api/jobs/status?ids=${ids.join(',')}`);
  const having = (status: string) => (data.jobs ?? []).filter((j) => j.status === status).map((j) => String(j.id));
  return { open: having('active'), closed: having('closed') };
}

// ------------------------------------------------------------------ Remotive (keyless, attribution required, max 4x/day)

/**
 * Remotive's terms ban showing its jobs to collect sign-ups, and Arbeitnow's free API is for non-commercial use. An app
 * other people sign up to can meet neither, so both are read only where one person runs the app for themselves.
 */
export const isPersonalFeedsEnabled = () => process.env.QWIKAPPLY_PERSONAL_FEEDS === 'true';

interface RemotiveJob {
  id?: number | string;
  url?: string;
  title?: string;
  company_name?: string;
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export function mapRemotive(j: RemotiveJob): FeedJob | null {
  if (!j.id || !j.title || !j.company_name || !j.url || !onHost(j.url, 'remotive.com')) return null;
  const where = (j.candidate_required_location ?? '').trim();
  return {
    source: 'remotive',
    externalId: String(j.id),
    title: j.title.trim(),
    url: j.url,
    companyName: j.company_name.trim(),
    location: !where ? 'Remote' : /\b(?:worldwide|anywhere)\b/i.test(where) ? 'Remote, Worldwide' : /\bremote\b/i.test(where) ? where : `Remote, ${where}`,
    descriptionHtml: j.description ?? '',
    salary: j.salary?.trim() || undefined,
    jobType: j.job_type?.replace(/_/g, ' ') || undefined,
    postedAt: j.publication_date ? validDate(new Date(j.publication_date)) : undefined,
  };
}

export async function* readRemotive(): AsyncGenerator<FeedJob[]> {
  const data = await atsFetchJson<{ jobs?: RemotiveJob[] }>('https://remotive.com/api/remote-jobs?category=software-dev');
  yield (data.jobs ?? []).map(mapRemotive).filter((j): j is FeedJob => j !== null);
}

// ------------------------------------------------------------------ We Work Remotely (official public RSS)

const WWR_FEEDS = [
  'https://weworkremotely.com/categories/remote-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-devops-sysadmin-jobs.rss',
];

export function mapWwrRss(xml: string): FeedJob[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const out: FeedJob[] = [];
  $('item').each((_i, el) => {
    const rawTitle = $(el).find('title').first().text().trim();
    const link = $(el).find('link').first().text().trim();
    const guid = $(el).find('guid').first().text().trim() || link;
    if (!rawTitle || !guid || !onHost(link, 'weworkremotely.com')) return;
    // Titles read "Company: Role". Without a company there is nobody to match or limit by, so the job is left out.
    const colon = rawTitle.indexOf(':');
    const companyName = rawTitle.slice(0, Math.max(colon, 0)).trim();
    const title = rawTitle.slice(colon + 1).trim();
    if (!companyName || !title) return;
    const region = $(el).find('region').first().text().trim();
    const pubDate = $(el).find('pubDate').first().text().trim();
    const type = $(el).find('type').first().text().trim();
    const descriptionHtml = $(el).find('description').first().text().trim();
    out.push({
      source: 'weworkremotely',
      externalId: guid,
      title,
      url: link,
      companyName,
      location: !region ? 'Remote' : /\b(?:anywhere|worldwide)\b/i.test(region) ? 'Remote, Worldwide' : `Remote, ${region}`,
      descriptionHtml,
      jobType: type || undefined,
      postedAt: pubDate ? validDate(new Date(pubDate)) : undefined,
    });
  });
  return out;
}

export async function* readWeWorkRemotely(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  for (let i = 0; i < WWR_FEEDS.length; i++) {
    const xml = await atsFetchText(WWR_FEEDS[i], { accept: 'application/rss+xml, application/xml, text/xml' });
    yield mapWwrRss(xml);
    if (i < WWR_FEEDS.length - 1) await pause();
  }
}

// ------------------------------------------------------------------ Arbeitnow (Germany / Europe / remote / visa)

interface ArbeitnowJob {
  slug?: string;
  company_name?: string;
  title?: string;
  description?: string;
  remote?: boolean;
  url?: string;
  job_types?: string[];
  location?: string;
  created_at?: number;
}

export function mapArbeitnow(j: ArbeitnowJob): FeedJob | null {
  if (!j.slug || !j.title || !j.company_name || !j.url || !onHost(j.url, 'www.arbeitnow.com')) return null;
  const loc = (j.location ?? '').trim();
  return {
    source: 'arbeitnow',
    externalId: j.slug,
    title: j.title.trim(),
    url: j.url,
    companyName: j.company_name.trim(),
    location: j.remote ? (loc && !/\bremote\b/i.test(loc) ? `Remote, ${loc}` : loc || 'Remote') : loc,
    descriptionHtml: j.description ?? '',
    jobType: j.job_types?.filter(Boolean).join(', ') || undefined,
    postedAt: j.created_at ? validDate(new Date(j.created_at * 1000)) : undefined,
  };
}

const ARBEITNOW_PAGES = 3;
export const isArbeitnowEnabled = () => isPersonalFeedsEnabled() && process.env.ARBEITNOW_ENABLED !== 'false';

export async function* readArbeitnow(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  for (let page = 1; page <= ARBEITNOW_PAGES; page++) {
    const data = await atsFetchJson<{ data?: ArbeitnowJob[]; links?: { next?: string | null } }>(
      `https://www.arbeitnow.com/api/job-board-api?page=${page}`,
    );
    const batch = (data.data ?? []).map(mapArbeitnow).filter((j): j is FeedJob => j !== null);
    if (batch.length) yield batch;
    if (!data.links?.next) return;
    await pause();
  }
}

// ------------------------------------------------------------------ Recruitee (keyless public JSON boards, EU-heavy)

export interface BoardEntry {
  name: string;
  slug: string;
}

const DEFAULT_RECRUITEE_BOARDS: BoardEntry[] = [
  { name: 'bunq', slug: 'bunq' },
  { name: 'Channable', slug: 'channable' },
];

function parseBoardEnv(raw: string | undefined, fallback: BoardEntry[]): BoardEntry[] {
  const extra = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9][a-z0-9-]{0,62}$/i.test(s))
    .map((slug) => ({ name: slug, slug: slug.toLowerCase() }));
  const seen = new Set<string>();
  return [...fallback, ...extra].filter((b) => (seen.has(b.slug) ? false : (seen.add(b.slug), true)));
}

/** Reads every board even when one of them fails, then reports the ones that did. */
async function* readBoards(boards: BoardEntry[], read: (b: BoardEntry) => Promise<FeedJob[]>, pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  const failed: string[] = [];
  for (let i = 0; i < boards.length; i++) {
    if (i) await pause();
    let jobs: FeedJob[] = [];
    try {
      jobs = await read(boards[i]);
    } catch (err: any) {
      failed.push(`${boards[i].slug} ${err.message}`);
    }
    yield jobs;
  }
  if (failed.length) throw new Error(failed.join(', '));
}

interface RecruiteeOffer {
  id?: number | string;
  slug?: string;
  title?: string;
  status?: string;
  location?: string;
  city?: string;
  country?: string;
  remote?: boolean;
  careers_url?: string;
  careers_apply_url?: string;
  description?: string;
  requirements?: string;
  published_at?: string;
}

export function mapRecruitee(board: BoardEntry, o: RecruiteeOffer): FeedJob | null {
  if (!o.id || !o.title || (o.status && o.status !== 'published')) return null;
  const link = o.careers_url || o.careers_apply_url || '';
  if (!/^https:\/\//i.test(link)) return null;
  const loc = [o.city, o.country].filter(Boolean).join(', ') || o.location?.trim() || '';
  return {
    source: 'recruitee',
    externalId: `${board.slug}:${o.id}`,
    title: o.title.trim(),
    url: link,
    companyName: board.name,
    location: o.remote ? (loc ? `Remote, ${loc}` : 'Remote') : loc,
    descriptionHtml: [o.description, o.requirements].filter(Boolean).join('\n'),
    postedAt: o.published_at ? validDate(new Date(o.published_at)) : undefined,
  };
}

export async function* readRecruitee(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  const boards = parseBoardEnv(process.env.RECRUITEE_BOARDS, DEFAULT_RECRUITEE_BOARDS);
  yield* readBoards(boards, async (b) => {
    const data = await atsFetchJson<{ offers?: RecruiteeOffer[] }>(`https://${b.slug}.recruitee.com/api/offers/`);
    return (data.offers ?? []).map((o) => mapRecruitee(b, o)).filter((j): j is FeedJob => j !== null);
  }, pause);
}

// ------------------------------------------------------------------ Personio (keyless public XML boards, DACH/EU-heavy)

const DEFAULT_PERSONIO_BOARDS: BoardEntry[] = [
  { name: '1Komma5Grad', slug: '1komma5grad' },
  { name: 'Personio', slug: 'personio' },
  { name: 'Westwing', slug: 'westwing' },
  { name: 'Clark', slug: 'clark' },
  { name: 'Finanzguru', slug: 'finanzguru' },
];

export function mapPersonioXml(board: BoardEntry, xml: string): FeedJob[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const out: FeedJob[] = [];
  $('position').each((_i, el) => {
    const id = $(el).find('id').first().text().trim();
    const title = $(el).find('name').first().text().trim();
    if (!id || !title) return;
    const office = $(el).find('office').first().text().trim();
    const emp = $(el).find('employmentType').first().text().trim();
    const createdAt = $(el).find('createdAt').first().text().trim();
    const applyUrl = $(el).find('applyUrl').first().text().trim();
    const url = /^https:\/\//i.test(applyUrl) ? applyUrl : `https://${board.slug}.jobs.personio.de/job/${id}`;
    const descParts: string[] = [];
    $(el).find('jobDescription').each((_j, d) => {
      const heading = $(d).find('name').first().text().trim();
      const val = $(d).find('value').first().text().trim();
      if (val) descParts.push(heading ? `<h3>${heading}</h3>${val}` : val);
    });
    const combined = $(el).find('jobDescriptionCombined').first().text().trim();
    out.push({
      source: 'personio',
      externalId: `${board.slug}:${id}`,
      title,
      url,
      companyName: $(el).find('subcompany').first().text().trim() || board.name,
      // The feed names an office, not a country, and these companies hire in several: one is never guessed.
      location: office,
      descriptionHtml: descParts.join('\n') || combined || '',
      jobType: emp || undefined,
      postedAt: createdAt ? validDate(new Date(createdAt)) : undefined,
    });
  });
  return out;
}

export async function* readPersonio(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  const boards = parseBoardEnv(process.env.PERSONIO_BOARDS, DEFAULT_PERSONIO_BOARDS);
  yield* readBoards(
    boards,
    async (b) => mapPersonioXml(b, await atsFetchText(`https://${b.slug}.jobs.personio.de/xml?language=en`, { accept: 'application/xml, text/xml' })),
    pause,
  );
}

// ------------------------------------------------------------------ Keyed country connectors (env-gated, 0 requests without keys)

interface UsaJobsItem {
  MatchedObjectId?: string;
  MatchedObjectDescriptor?: {
    PositionTitle?: string;
    OrganizationName?: string;
    PositionURI?: string;
    PositionLocationDisplay?: string;
    PublicationStartDate?: string;
    PositionRemuneration?: { MinimumRange?: string; MaximumRange?: string; RateIntervalCode?: string }[];
    UserArea?: { Details?: { JobSummary?: string } };
  };
}

export const isUsaJobsEnabled = () => Boolean(process.env.USAJOBS_API_KEY?.trim() && process.env.USAJOBS_EMAIL?.trim());

export function mapUsaJobs(item: UsaJobsItem): FeedJob | null {
  const d = item.MatchedObjectDescriptor;
  if (!item.MatchedObjectId || !d?.PositionTitle || !d.OrganizationName || !d.PositionURI || !onHost(d.PositionURI, 'www.usajobs.gov')) return null;
  const rem = d.PositionRemuneration?.[0];
  const salary = formatPay([{
    min: rem?.MinimumRange ? Number(rem.MinimumRange) : undefined,
    max: rem?.MaximumRange ? Number(rem.MaximumRange) : undefined,
    currency: 'USD',
    period: rem?.RateIntervalCode === 'Per Hour' ? 'hour' : 'year',
  }]);
  return {
    source: 'usajobs',
    externalId: item.MatchedObjectId,
    title: d.PositionTitle.trim(),
    url: d.PositionURI,
    companyName: d.OrganizationName.trim(),
    location: d.PositionLocationDisplay?.trim() || 'United States',
    descriptionHtml: d.UserArea?.Details?.JobSummary ?? '',
    salary,
    postedAt: d.PublicationStartDate ? validDate(new Date(d.PublicationStartDate)) : undefined,
  };
}

export async function* readUsaJobs(): AsyncGenerator<FeedJob[]> {
  if (!isUsaJobsEnabled()) return;
  const data = await atsFetchJson<{ SearchResult?: { SearchResultItems?: UsaJobsItem[] } }>(
    'https://data.usajobs.gov/api/search?Keyword=Software%20Engineer&ResultsPerPage=100',
    {
      headers: {
        Host: 'data.usajobs.gov',
        'User-Agent': process.env.USAJOBS_EMAIL!.trim(),
        'Authorization-Key': process.env.USAJOBS_API_KEY!.trim(),
      },
    },
  );
  yield (data.SearchResult?.SearchResultItems ?? []).map(mapUsaJobs).filter((j): j is FeedJob => j !== null);
}

interface AdzunaJob {
  id?: string | number;
  title?: string;
  description?: string;
  redirect_url?: string;
  created?: string;
  contract_time?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  salary_min?: number;
  salary_max?: number;
}

const ADZUNA_COUNTRY_INFO: Record<string, { label: string; currency: string }> = {
  gb: { label: 'United Kingdom', currency: 'GBP' },
  us: { label: 'United States', currency: 'USD' },
  in: { label: 'India', currency: 'INR' },
  de: { label: 'Germany', currency: 'EUR' },
  ca: { label: 'Canada', currency: 'CAD' },
  au: { label: 'Australia', currency: 'AUD' },
  nl: { label: 'Netherlands', currency: 'EUR' },
  sg: { label: 'Singapore', currency: 'SGD' },
  fr: { label: 'France', currency: 'EUR' },
  pl: { label: 'Poland', currency: 'PLN' },
  br: { label: 'Brazil', currency: 'BRL' },
  za: { label: 'South Africa', currency: 'ZAR' },
};

export const isAdzunaEnabled = () => Boolean(process.env.ADZUNA_APP_ID?.trim() && process.env.ADZUNA_APP_KEY?.trim());

function isAdzunaUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(?:^|\.)adzuna\.(?:co\.uk|com|in|de|ca|com\.au|nl|sg|fr|pl|com\.br|co\.za)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function mapAdzuna(country: string, j: AdzunaJob): FeedJob | null {
  const companyName = j.company?.display_name?.trim();
  if (!j.id || !j.title || !companyName || !j.redirect_url || !isAdzunaUrl(j.redirect_url)) return null;
  const info = ADZUNA_COUNTRY_INFO[country] ?? { label: country.toUpperCase(), currency: 'USD' };
  const loc = j.location?.display_name?.trim();
  return {
    source: 'adzuna',
    externalId: `${country}:${j.id}`,
    title: j.title.trim(),
    url: j.redirect_url,
    companyName,
    location: loc ? `${loc}, ${info.label}` : info.label,
    descriptionHtml: j.description ?? '',
    salary: formatPay([{ min: j.salary_min, max: j.salary_max, currency: info.currency, period: 'year' }]),
    jobType: j.contract_time?.replace(/_/g, ' ') || undefined,
    postedAt: j.created ? validDate(new Date(j.created)) : undefined,
  };
}

export async function* readAdzuna(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  if (!isAdzunaEnabled()) return;
  const appId = encodeURIComponent(process.env.ADZUNA_APP_ID!.trim());
  const appKey = encodeURIComponent(process.env.ADZUNA_APP_KEY!.trim());
  const rawCountries = process.env.ADZUNA_COUNTRIES?.trim() || 'gb,us,in,de,ca,au,nl,sg,fr';
  const countries = rawCountries.split(',').map((c) => c.trim().toLowerCase()).filter((c) => c in ADZUNA_COUNTRY_INFO);
  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const url = `https://api.adzuna.com/v1/api/jobs/${c}/search/1?app_id=${appId}&app_key=${appKey}&results_per_page=50&what=software%20engineer`;
    const data = await atsFetchJson<{ results?: AdzunaJob[] }>(url);
    yield (data.results ?? []).map((j) => mapAdzuna(c, j)).filter((j): j is FeedJob => j !== null);
    if (i < countries.length - 1) await pause();
  }
}

interface TheMuseJob {
  id?: number | string;
  name?: string;
  contents?: string;
  publication_date?: string;
  refs?: { landing_page?: string };
  company?: { name?: string };
  locations?: { name?: string }[];
  type?: string;
}

export const isTheMuseEnabled = () => Boolean(process.env.THEMUSE_API_KEY?.trim());

export function mapTheMuse(j: TheMuseJob): FeedJob | null {
  const link = j.refs?.landing_page ?? '';
  if (!j.id || !j.name || !j.company?.name || !onHost(link, 'www.themuse.com')) return null;
  const locs = (j.locations ?? []).map((l) => l.name?.trim()).filter(Boolean).join(', ');
  return {
    source: 'themuse',
    externalId: String(j.id),
    title: j.name.trim(),
    url: link,
    companyName: j.company.name.trim(),
    location: locs,
    descriptionHtml: j.contents ?? '',
    jobType: j.type || undefined,
    postedAt: j.publication_date ? validDate(new Date(j.publication_date)) : undefined,
  };
}

export async function* readTheMuse(): AsyncGenerator<FeedJob[]> {
  if (!isTheMuseEnabled()) return;
  const data = await atsFetchJson<{ results?: TheMuseJob[] }>(
    'https://www.themuse.com/api/public/v2/jobs?category=Software%20Engineering&page=1',
    { headers: { 'X-Muse-Api-Key': process.env.THEMUSE_API_KEY!.trim() } },
  );
  yield (data.results ?? []).map(mapTheMuse).filter((j): j is FeedJob => j !== null);
}
