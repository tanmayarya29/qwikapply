import { atsFetchJson } from '../ats/ats-http';
import { formatPay, type PayRange } from '../ats/pay-range';

export type FeedSource = 'himalayas' | 'jobicy' | 'remoteok' | 'platsbanken';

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
