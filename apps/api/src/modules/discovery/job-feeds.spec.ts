import { afterEach, describe, it, expect, vi } from 'vitest';
import { JobFeedsService } from './job-feeds.service';
import { mapHimalayas, mapJobicy } from './job-feeds';

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../ats/ats-http', () => ({ atsFetchJson: fetchJson }));
afterEach(() => fetchJson.mockReset());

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

const serve = (himaJobs: any[] | Error) =>
  fetchJson.mockImplementation(async (url: string) => {
    if (url.includes('/status?')) return { jobs: [{ id: 7, status: 'active' }, { id: 8, status: 'closed' }, { id: 9, status: 'unknown' }] };
    if (url.includes('jobicy.com')) return { jobs: [jobicy()], hasMore: false };
    if (himaJobs instanceof Error) throw himaJobs;
    return { jobs: url.includes('country=India') && url.endsWith('page=1') ? himaJobs : [] };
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
    const updates = prisma.jobListing.updateMany.mock.calls.map((c: any) => c[0]);
    expect(updates).toContainEqual({ where: { platform: 'jobicy', externalId: { in: ['8'] } }, data: { isActive: false } });
    expect(updates.filter((u: any) => u.where.scrapedAt?.lt).map((u: any) => u.where.platform)).toEqual(['himalayas', 'jobicy']);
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
