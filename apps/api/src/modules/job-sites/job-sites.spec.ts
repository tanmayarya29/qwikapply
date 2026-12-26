import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { publicJobUrl } from '../../common/manual-apply';
import { JobSitesService } from './job-sites.service';
import { placesMeet, sameCompany, sameTitle } from './same-role';

const NOW = new Date('2026-12-25T10:00:00Z');
const MAIL = 'https://mail.google.com/mail/#search/rfc822msgid%3Aa';
const lead = (o: object = {}) => ({ id: 'l1', userId: 'u1', source: 'naukri', title: 'Backend Engineer', company: 'Acme Pvt Ltd', location: 'Bengaluru', url: MAIL, jobKey: 'naukri:x', skills: [], emailedAt: NOW, dismissedAt: null, createdAt: NOW, ...o });
const posting = (o: object = {}) => ({ id: 'j1', title: 'Backend Engineer', location: 'Bangalore, India', url: 'https://jobs.lever.co/acme/1', company: { name: 'Acme' }, ...o });

function setup(o: { leads?: any[]; sent?: any[]; postings?: any[]; application?: any } = {}) {
  const leads = o.leads ?? [lead()];
  const prisma: any = {
    gmailConfig: { findUnique: vi.fn(async () => ({ status: 'active' })) },
    jobLead: { findMany: vi.fn(async () => leads), findFirst: vi.fn(async ({ where }: any) => leads.find((l) => l.id === where.id && l.userId === where.userId) ?? null), update: vi.fn() },
    application: { findMany: vi.fn(async () => (o.sent ?? []).map((job) => ({ job }))), findUnique: vi.fn(async () => o.application ?? null), upsert: vi.fn(async () => ({ id: 'a1' })) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Python'] }, rawText: '' })) },
    jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['Backend Engineer'] })) },
    applicationProfile: { findUnique: vi.fn(async () => ({ country: 'India' })) },
    company: { findMany: vi.fn(async () => [{ id: 'c1', name: 'Acme', sponsorCountries: [] }, { id: 'c2', name: 'Acme Bank', sponsorCountries: ['united kingdom'] }]), findFirst: vi.fn(async (): Promise<any> => null), create: vi.fn(async () => ({ id: 'c9' })) },
    jobListing: { findMany: vi.fn(async () => o.postings ?? [posting()]), findUniqueOrThrow: vi.fn(async () => ({ title: 'Backend Engineer', description: 'Python' })), upsert: vi.fn(async () => ({ id: 'j9' })) },
  };
  return { prisma, svc: new JobSitesService(prisma) };
}

describe('the same role under two spellings', () => {
  it('compares companies by name, and trusts no shortened one', () => {
    expect([sameCompany('Acme Pvt Ltd', 'ACME'), sameCompany('Acme', 'Acme Bank'), sameCompany('Acme US-India O...', 'Acme US-India O'), sameCompany(null, 'Acme')]).toEqual([true, false, false, false]);
  });
  it('takes a shortened title only when enough of it is left', () => {
    expect([sameTitle('Senior Software Engineer (Fron...', 'Senior Software Engineer (Frontend)'), sameTitle('Software E...', 'Software Engineer'), sameTitle('SRE', 'SRE II')]).toEqual([true, false, false]);
  });
  it('takes work from home as India or remote, but not another city or country', () => {
    expect(['India', 'Remote', 'Remote, India', 'India (Remote)'].map((p) => placesMeet('Work From Home', p))).toEqual([true, true, true, true]);
    expect(['Pune', 'United States', 'Remote - US', null].map((p) => placesMeet('Work From Home', p))).toEqual([false, false, false, false]);
  });
  it('needs a city in common', () => {
    expect([placesMeet('Hybrid - Bengaluru, Chennai', 'Bangalore, India'), placesMeet('Pune', 'Bangalore'), placesMeet(null, 'Pune')]).toEqual([true, false, true]);
  });
});

describe('jobs from the sites', () => {
  it('puts the best fit first under each site and finds the company’s own posting', async () => {
    const leads = [lead({ id: 'a', title: 'Accountant' }), lead({ id: 'b' }), lead({ id: 'c', source: 'instahyre', url: 'https://www.instahyre.com/job-1-x/', title: 'SRE' })];
    const { svc, prisma } = setup({ leads });
    const r = await svc.get('u1', NOW);
    expect(r.mailConnected).toBe(true);
    expect(r.sites.map((s) => [s.site, s.jobs.map((j) => j.id)])).toEqual([['instahyre', ['c']], ['naukri', ['b', 'a']], ['foundit', []]]);
    expect(r.sites[1].jobs[0]).toMatchObject({ matchesRole: true, opensEmail: true, companyPosting: { title: 'Backend Engineer', location: 'Bangalore, India', url: 'https://jobs.lever.co/acme/1' } });
    expect(r.sites[1].jobs[1].companyPosting).toBeNull();
    expect(r.sites[0].jobs[0].opensEmail).toBe(false);
    expect(prisma.jobListing.findMany.mock.calls[0][0].where).toMatchObject({ companyId: { in: ['c1'] }, isActive: true });
  });
  it('says of each job abroad whether the employer is a known sponsor', async () => {
    const leads = [lead({ id: 'a', location: 'Pune' }), lead({ id: 'b', company: 'Acme Bank', location: 'London, United Kingdom' }), lead({ id: 'c', location: 'Berlin, Germany' }), lead({ id: 'd', location: null })];
    const jobs = (await setup({ leads }).svc.get('u1', NOW)).sites[1].jobs;
    expect(Object.fromEntries(jobs.map((j) => [j.id, j.visa]))).toEqual({ a: 'not_needed', b: 'may_sponsor', c: 'unknown', d: null });
  });
  it('leaves out a role already applied to', async () => {
    const { svc } = setup({ sent: [{ title: 'Backend Engineer', location: 'Bangalore', company: { name: 'Acme' } }] });
    expect((await svc.get('u1', NOW)).sites[1].jobs).toEqual([]);
  });
});

describe('the company’s own posting', () => {
  it('becomes one of the user’s jobs, for the user to approve', async () => {
    const { svc, prisma } = setup();
    expect(await svc.takeCompanyPosting('u1', 'l1', NOW)).toEqual({ applicationId: 'a1' });
    expect(prisma.application.upsert.mock.calls[0][0].create).toMatchObject({ userId: 'u1', jobId: 'j1', status: 'matched', matchSource: 'rules' });
  });
  it('uses the application that is already there', async () => {
    const { svc, prisma } = setup({ application: { id: 'old' } });
    expect(await svc.takeCompanyPosting('u1', 'l1', NOW)).toEqual({ applicationId: 'old' });
    expect(prisma.application.upsert).not.toHaveBeenCalled();
  });
  it('is refused when it closed, or the job is another user’s', async () => {
    await expect(setup({ postings: [] }).svc.takeCompanyPosting('u1', 'l1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup().svc.takeCompanyPosting('u2', 'l1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('“I applied”', () => {
  it('tracks a private copy as sent, and hides the job', async () => {
    const { svc, prisma } = setup({ leads: [lead({ title: 'Backend Engineer (Pay...' })] });
    await svc.applied('u1', 'l1', NOW);
    const job = prisma.jobListing.upsert.mock.calls[0][0].create;
    expect(job).toMatchObject({ companyId: 'c9', title: 'Backend Engineer (Pay', platform: 'job_alert', isActive: false });
    expect(job.url).toMatch(/^https:\/\/mail\.google\.com\/mail\/\?job=[0-9a-f]{24}#search\//);
    expect(publicJobUrl(job)).toBe('');
    expect(prisma.application.upsert.mock.calls[0][0].create).toMatchObject({ status: 'submitted', appliedAt: NOW });
    expect(prisma.jobLead.update).toHaveBeenCalledWith({ where: { id: 'l1' }, data: { dismissedAt: NOW } });
  });
  it('keeps two users’ copies of one job apart, and shows others the plain link', async () => {
    const urls = await Promise.all(['l1', 'l2'].map(async (id, i) => {
      const { svc, prisma } = setup({ leads: [lead({ id, userId: `u${i}`, source: 'instahyre', url: 'https://www.instahyre.com/job-1-x/' })] });
      await svc.applied(`u${i}`, id, NOW);
      return prisma.jobListing.upsert.mock.calls[0][0].create.url;
    }));
    expect(urls[0]).not.toBe(urls[1]);
    expect(publicJobUrl({ url: urls[0], platform: 'job_alert' })).toBe('https://www.instahyre.com/job-1-x/');
  });
  it('needs a company name', async () => {
    await expect(setup({ leads: [lead({ company: null })] }).svc.applied('u1', 'l1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
