import { atsFetchJson } from '../ats/ats-http';
import { formatPay, type PayRange } from '../ats/pay-range';

export type FeedSource = 'himalayas' | 'jobicy';

export interface FeedJob {
  source: FeedSource;
  externalId: string;
  title: string;
  /** The feed's own page for the job. Both feeds require every apply link to go there. */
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

/** Himalayas searches: the launch regions, newest first, plus jobs open to anyone. */
const HIMALAYAS_SEARCHES = [
  'country=India', 'country=United%20Arab%20Emirates', 'country=Saudi%20Arabia', 'country=Singapore', 'country=Germany',
  'country=United%20Kingdom', 'country=Netherlands', 'country=United%20States', 'worldwide=true',
];
const HIMALAYAS_PAGES = 3;
const JOBICY_PAGES = 5;

/** `pause` runs between requests. Both generators stop at the first failed request; what they already gave is kept. */
export async function* readHimalayas(pause: () => Promise<void>): AsyncGenerator<FeedJob[]> {
  for (const where of HIMALAYAS_SEARCHES) {
    for (let page = 1; page <= HIMALAYAS_PAGES; page++) {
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

/** Splits stored Jobicy ids into open and closed. Ids Jobicy calls unknown are in neither list. At most 100 ids a call. */
export async function jobicyStatus(ids: string[]): Promise<{ open: string[]; closed: string[] }> {
  const data = await atsFetchJson<{ jobs?: { id: number; status: string }[] }>(`https://jobicy.com/api/jobs/status?ids=${ids.join(',')}`);
  const having = (status: string) => (data.jobs ?? []).filter((j) => j.status === status).map((j) => String(j.id));
  return { open: having('active'), closed: having('closed') };
}
