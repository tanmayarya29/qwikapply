import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { JobFeedsService } from './job-feeds.service';
import {
  mapAdzuna,
  mapArbeitnow,
  mapHimalayas,
  mapJobicy,
  mapPersonioXml,
  mapPlatsbanken,
  mapRecruitee,
  mapRemoteOk,
  mapRemotive,
  mapTheMuse,
  mapUsaJobs,
  mapWwrRss,
} from './job-feeds';

const fetchJson = vi.hoisted(() => vi.fn());
const fetchText = vi.hoisted(() => vi.fn());
vi.mock('../ats/ats-http', () => ({ atsFetchJson: fetchJson, atsFetchText: fetchText }));
beforeEach(() => vi.stubEnv('QWIKAPPLY_PERSONAL_FEEDS', 'true'));
afterEach(() => {
  vi.unstubAllEnvs();
  fetchJson.mockReset();
  fetchText.mockReset();
});

const NOW = Date.parse('2026-12-24T00:00:00Z');
const hima = (over: any = {}) => ({
  guid: 'g1', title: 'Software Engineer', companyName: 'Acme', applicationLink: 'https://himalayas.app/companies/acme/jobs/se?utm_source=api',
  locationRestrictions: ['India', 'Singapore'], description: '<p>Hi</p>', minSalary: 30000, maxSalary: 50000, currency: 'USD', salaryPeriod: 'annual',
  employmentType: 'Full Time', expiryDate: 4102444800, ...over,
});
const jobicy = (over: any = {}) => ({
  id: 7, url: 'https://jobicy.com/jobs/7-se', jobTitle: 'Backend Engineer', companyName: 'Beta', jobGeo: 'Germany,  UK', jobType: ['Full-Time'],
  jobDescription: '<p>Yo</p>', pubDate: '2026-12-23T05:00:00+00:00', expiryDate: '2100-01-01T00:00:00+00:00', ...over,
});

describe('feed mapping', () => {
  it('keeps the feed’s own apply link, places and pay', () => {
    expect(mapHimalayas(hima(), NOW)).toMatchObject({
      url: 'https://himalayas.app/companies/acme/jobs/se?utm_source=api', location: 'Remote, India, Singapore', salary: 'USD 30,000 to 50,000 a year',
    });
    expect(mapJobicy(jobicy(), NOW)).toMatchObject({ url: 'https://jobicy.com/jobs/7-se', location: 'Remote, Germany, UK', salary: undefined });
    expect(mapJobicy(jobicy({ jobGeo: 'Anywhere' }), NOW)?.location).toBe('Remote, Worldwide');
    expect(mapHimalayas(hima({ salaryPeriod: 'fortnightly' }), NOW)?.salary).toBe('USD 30,000 to 50,000');
  });

  it('drops expired jobs and links that leave the feed', () => {
    expect(mapHimalayas(hima({ expiryDate: NOW / 1000 - 1 }), NOW)).toBeNull();
    expect(mapJobicy(jobicy({ expiryDate: '2026-12-01T00:00:00Z' }), NOW)).toBeNull();
    expect(mapHimalayas(hima({ applicationLink: 'https://evil.test/x' }), NOW)).toBeNull();
    expect(mapJobicy(jobicy({ url: 'javascript:alert(1)' }), NOW)).toBeNull();
  });
});

function setup(existing: { title: string }[] = []) {
  const prisma: any = {
    company: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: 'co1' })) },
    jobListing: {
      findMany: vi.fn(async (a: any) => (a.select.externalId ? [{ externalId: '7' }, { externalId: '8' }, { externalId: '9' }] : existing)),
      upsert: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  };
  const svc = new JobFeedsService(prisma, {} as any);
  svc.pause = async () => undefined;
  return { svc, prisma };
}

const hostOf = (url: string) => new URL(url).hostname;
const serve = (himaJobs: any[] | Error) => {
  fetchText.mockImplementation(async (url: string) => {
    const h = hostOf(url);
    if (h === 'weworkremotely.com') return '<rss><channel></channel></rss>';
    if (h.endsWith('.jobs.personio.de')) return '<workzag-jobs></workzag-jobs>';
    return '';
  });
  fetchJson.mockImplementation(async (url: string) => {
    const h = hostOf(url);
    if (url.includes('/status?')) return { jobs: [{ id: 7, status: 'active' }, { id: 8, status: 'closed' }, { id: 9, status: 'unknown' }] };
    if (h === 'jobicy.com') return { jobs: [jobicy()], hasMore: false };
    if (h === 'remoteok.com') return [];
    if (h === 'jobsearch.api.jobtechdev.se') return { hits: [] };
    if (h === 'remotive.com') return { jobs: [] };
    if (h === 'www.arbeitnow.com') return { data: [], links: {} };
    if (h.endsWith('.recruitee.com')) return { offers: [] };
    if (himaJobs instanceof Error) throw himaJobs;
    return { jobs: url.includes('country=India') && url.endsWith('page=1') ? himaJobs : [] };
  });
};

const EN = 'You will work with the team and own our platform. The role is for you if you like the cloud and our tools. '.repeat(3);
const swedish = (over: any = {}) => ({
  id: '31', webpage_url: 'https://arbetsformedlingen.se/platsbanken/annonser/31', headline: ' AI  Engineer', employer: { name: 'Nexer AB' },
  workplace_address: { city: 'Lund' }, description: { text: EN }, application_deadline: '2100-01-01T00:00:00', ...over,
});

describe('Remote OK and Platsbanken', () => {
  it('never reads an empty Remote OK location as "anyone may apply"', () => {
    const job = { id: '1', position: 'Dev', company: 'Acme', url: 'https://remoteOK.com/remote-jobs/1', location: 'US Only' };
    expect(mapRemoteOk(job)?.location).toBe('Remote, US');
    expect(mapRemoteOk({ ...job, location: '' })?.location).toBe('Remote');
    expect(mapRemoteOk({ legal: 'terms' } as any)).toBeNull();
  });
  it('keeps open Swedish ads that are written in English', () => {
    expect(mapPlatsbanken(swedish(), NOW)).toMatchObject({ source: 'platsbanken', title: 'AI Engineer', location: 'Lund, Sweden', companyName: 'Nexer AB' });
    expect(mapPlatsbanken(swedish({ description: { text: 'Vi söker dig som vill arbeta med oss och utveckla system för våra kunder.' } }), NOW)).toBeNull();
    expect(mapPlatsbanken(swedish({ application_deadline: '2026-01-01T00:00:00' }), NOW)).toBeNull();
    expect(mapPlatsbanken(swedish({ removed: true }), NOW)).toBeNull();
  });
});

describe('new public feeds and keyed country connectors', () => {
  it('maps Remotive, We Work Remotely RSS, and Arbeitnow safely', () => {
    expect(mapRemotive({
      id: 42, url: 'https://remotive.com/remote-jobs/software-dev/dev-42', title: 'Backend Engineer',
      company_name: 'Example Co', candidate_required_location: 'Worldwide', job_type: 'full_time',
    })).toMatchObject({ source: 'remotive', location: 'Remote, Worldwide', jobType: 'full time' });
    expect(mapRemotive({ id: 1, url: 'https://evil.test/x', title: 'Dev', company_name: 'A' })).toBeNull();

    const wwr = mapWwrRss(`<rss><channel><item>
      <title>Acme: Senior Platform Engineer</title>
      <link>https://weworkremotely.com/remote-jobs/acme-senior</link>
      <guid>g-1</guid><region>Anywhere in the World</region><type>Full-Time</type>
      <description>&lt;p&gt;Build APIs&lt;/p&gt;</description>
    </item><item>
      <title>Bad: Host</title><link>https://evil.test/x</link><guid>g-2</guid>
    </item></channel></rss>`);
    expect(wwr).toHaveLength(1);
    expect(wwr[0]).toMatchObject({ source: 'weworkremotely', companyName: 'Acme', title: 'Senior Platform Engineer', location: 'Remote, Worldwide' });

    expect(mapArbeitnow({
      slug: 'se-1', company_name: 'BerlinCo', title: 'Software Engineer', remote: true,
      url: 'https://www.arbeitnow.com/jobs/se-1', location: 'Berlin', created_at: 1700000000,
    })).toMatchObject({ source: 'arbeitnow', location: 'Remote, Berlin' });
    expect(mapArbeitnow({ slug: 'x', company_name: 'A', title: 'Dev', url: 'https://evil.test/x' })).toBeNull();
  });

  it('maps Recruitee JSON and Personio XML public boards', () => {
    expect(mapRecruitee({ name: 'ExampleNL', slug: 'examplenl' }, {
      id: 9, title: 'Data Engineer', status: 'published', city: 'Amsterdam', country: 'Netherlands',
      careers_url: 'https://careers.examplenl.test/o/data-engineer',
    })).toMatchObject({ source: 'recruitee', externalId: 'examplenl:9', location: 'Amsterdam, Netherlands' });
    expect(mapRecruitee({ name: 'ExampleNL', slug: 'examplenl' }, { id: 10, title: 'Draft', status: 'draft', careers_url: 'https://x.test' })).toBeNull();

    const per = mapPersonioXml({ name: 'ExampleDE', slug: 'examplede' }, `<workzag-jobs><position>
      <id>55</id><name>Backend Engineer</name><office>Munich</office><employmentType>permanent</employmentType>
      <applyUrl>https://examplede.jobs.personio.de/job/55</applyUrl>
      <jobDescriptions><jobDescription><name>Role</name><value>&lt;p&gt;Go services&lt;/p&gt;</value></jobDescription></jobDescriptions>
    </position></workzag-jobs>`);
    expect(per).toHaveLength(1);
    expect(per[0]).toMatchObject({ source: 'personio', externalId: 'examplede:55', location: 'Munich', companyName: 'ExampleDE' });
  });

  it('never makes up a place or a company', () => {
    expect(mapArbeitnow({ slug: 's', company_name: 'A', title: 'Dev', url: 'https://www.arbeitnow.com/jobs/s' })?.location).toBe('');
    expect(mapRecruitee({ name: 'A', slug: 'a' }, { id: 1, title: 'Dev', careers_url: 'https://a.test/1' })?.location).toBe('');
    expect(mapTheMuse({ id: 1, name: 'Dev', company: { name: 'A' }, refs: { landing_page: 'https://www.themuse.com/jobs/a/1' } })?.location).toBe('');
    expect(mapAdzuna('gb', { id: 1, title: 'Dev', redirect_url: 'https://www.adzuna.co.uk/jobs/land/ad/1' })).toBeNull();
    expect(mapWwrRss('<rss><channel><item><title>Dev</title><link>https://weworkremotely.com/remote-jobs/x</link></item></channel></rss>')).toEqual([]);
  });

  it('maps USAJOBS, Adzuna, and The Muse with host guards', () => {
    expect(mapUsaJobs({
      MatchedObjectId: 'u1',
      MatchedObjectDescriptor: {
        PositionTitle: 'IT Specialist', OrganizationName: 'Agency', PositionURI: 'https://www.usajobs.gov/job/1',
        PositionLocationDisplay: 'Remote', PositionRemuneration: [{ MinimumRange: '100000', MaximumRange: '140000', RateIntervalCode: 'Per Year' }],
      },
    })).toMatchObject({ source: 'usajobs', salary: 'USD 100,000 to 140,000 a year' });
    expect(mapAdzuna('gb', {
      id: 'a1', title: 'Software Engineer', redirect_url: 'https://www.adzuna.co.uk/jobs/land/ad/1',
      company: { display_name: 'UKCo' }, location: { display_name: 'London' }, salary_min: 70000, salary_max: 90000,
    })).toMatchObject({ source: 'adzuna', externalId: 'gb:a1', location: 'London, United Kingdom', salary: 'GBP 70,000 to 90,000 a year' });
    expect(mapTheMuse({
      id: 7, name: 'Full Stack Engineer', company: { name: 'MuseCo' },
      refs: { landing_page: 'https://www.themuse.com/jobs/museco/full-stack' }, locations: [{ name: 'New York, NY' }],
    })).toMatchObject({ source: 'themuse', location: 'New York, NY' });
  });
});

describe('JobFeedsService.syncAll', () => {
  it('stores technical jobs under their source and closes the ones Jobicy says are closed', async () => {
    serve([hima(), hima({ guid: 'g2', title: 'Account Manager' })]);
    const { svc, prisma } = setup();
    await svc.syncAll();
    expect(prisma.jobListing.upsert.mock.calls.map((c: any) => [c[0].create.platform, c[0].create.title])).toEqual([
      ['himalayas', 'Software Engineer'],
      ['jobicy', 'Backend Engineer'],
    ]);
    expect(prisma.jobListing.upsert.mock.calls[0][0].create).toMatchObject({ remote: true, countries: ['india', 'singapore'], sponsorship: null });
    const updates = prisma.jobListing.updateMany.mock.calls.map((c: any) => c[0]);
    expect(updates).toContainEqual({ where: { platform: 'jobicy', externalId: { in: ['8'] } }, data: { isActive: false } });
    // Keyed sources (usajobs, adzuna, themuse) are skipped when no API keys are configured.
    expect(updates.filter((u: any) => u.where.scrapedAt?.lt).map((u: any) => u.where.platform)).toEqual([
      'himalayas', 'jobicy', 'remoteok', 'platsbanken', 'remotive', 'weworkremotely', 'arbeitnow', 'recruitee', 'personio',
    ]);
  });

  it('reads Remotive and Arbeitnow only on a personal install, and closes their jobs elsewhere', async () => {
    for (const value of ['', 'false']) {
      vi.stubEnv('QWIKAPPLY_PERSONAL_FEEDS', value);
      fetchJson.mockClear();
      serve([]);
      const { svc, prisma } = setup();
      await svc.syncAll();
      expect(fetchJson.mock.calls.map((c: any) => hostOf(c[0])).filter((h: string) => /remotive|arbeitnow/.test(h))).toEqual([]);
      for (const platform of ['remotive', 'arbeitnow']) {
        expect(prisma.jobListing.updateMany).toHaveBeenCalledWith({ where: { platform, isActive: true }, data: { isActive: false } });
      }
    }
  });

  it('reads the other boards when one does not answer, and reports it', async () => {
    serve([]);
    const other = fetchJson.getMockImplementation()!;
    fetchJson.mockImplementation(async (url: string) => {
      if (hostOf(url) === 'bunq.recruitee.com') throw new Error('HTTP 404');
      if (hostOf(url) === 'channable.recruitee.com') return { offers: [{ id: 1, title: 'Software Engineer', careers_url: 'https://jobs.channable.com/o/se' }] };
      return other(url);
    });
    const { svc, prisma } = setup();
    await expect(svc.syncAll()).rejects.toThrow('recruitee: bunq HTTP 404');
    expect(prisma.jobListing.upsert.mock.calls.map((c: any) => c[0].create.platform)).toContain('recruitee');
  });

  it('skips a job the company’s own board already lists', async () => {
    serve([hima()]);
    const { svc, prisma } = setup([{ title: 'Software  engineer' }, { title: 'Backend Engineer' }]);
    await svc.syncAll();
    expect(prisma.jobListing.upsert).not.toHaveBeenCalled();
  });

  it('still reads the second feed when the first fails, and reports the failure', async () => {
    serve(new Error('HTTP 429'));
    const { svc, prisma } = setup();
    await expect(svc.syncAll()).rejects.toThrow('himalayas: HTTP 429');
    expect(prisma.jobListing.upsert).toHaveBeenCalledTimes(1);
  });
});
