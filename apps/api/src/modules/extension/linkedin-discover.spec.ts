import { describe, expect, it, vi } from 'vitest';
import { LinkedInDiscoverService, linkedInSearchUrl } from './linkedin-discover.service';

const NOW = new Date('2026-12-24T10:00:00Z');
const view = (n: number) => `https://www.linkedin.com/jobs/view/40000000${n}/`;
const lead = (n: number, title: string, company: string, location: string, hoursAgo = 1) => ({
  id: String(n), source: 'linkedin', title, company, location, url: view(n), emailedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000),
});
const sent = (title: string, company: string, location: string, url = 'https://example.com/x', daysAgo = 60) => ({
  appliedAt: new Date(NOW.getTime() - daysAgo * 86_400_000), job: { url, title, location, company: { name: company } },
});

function setup(o: { leads?: any[]; postings?: Map<string, object>; sent?: any[]; companies?: any[]; prefs?: object; settings?: object } = {}) {
  const settings = { linkedinOnlyMatching: true, companyCooldownDays: 30, excludeCompanies: ['BadCo'], includeCompanies: [], excludeKeywords: ['sales'], includeKeywords: ['rust'], activeDays: [], perPlatformDailyCap: {}, timezone: 'UTC', activeHoursStart: 9, activeHoursEnd: 18, dailyCap: 20, mode: 'auto', ...o.settings };
  const prisma: any = {
    jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['Backend Engineer'], locations: ['Pune'], abroadIfSponsored: true, ...o.prefs })) },
    application: { findMany: vi.fn(async () => o.sent ?? []) },
    applicationProfile: { findUnique: vi.fn(async () => ({ country: 'India' })) },
    company: { findMany: vi.fn(async () => o.companies ?? []) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Python', 'Kafka'] }, rawText: '' })) },
    jobLead: { findFirst: vi.fn(async () => (o.leads?.[0] ? { location: o.leads[0].location } : null)) },
  };
  const easy: any = { status: vi.fn(async () => ({ available: true, enabled: false, allowed: false, code: 'off', reason: 'Off', nextAllowedAt: null, startedToday: 0, dailyLimit: 10, rules: null })) };
  const leads: any = { list: vi.fn(async () => o.leads ?? []) };
  const config: any = { get: () => 'https://app.example.com/, https://other.example.com' };
  return { prisma, leads, svc: new LinkedInDiscoverService(prisma, { get: vi.fn(async () => settings) } as any, easy, leads, config, { companyPostings: vi.fn(async () => o.postings ?? new Map()) } as any, { canApply: (url?: string) => !!url } as any) };
}
const titles = async (o: Parameters<typeof setup>[0]) => (await setup(o).svc.discover('u1', NOW)).jobs.map((j) => `${j.title}, ${j.company}`);

describe('the LinkedIn search', () => {
  it('asks for the roles and place, the last 24 hours, newest first (all Apply types)', () => {
    const p = new URL(linkedInSearchUrl(['Backend Engineer', 'SRE'], ['Pune', 'Delhi'])).searchParams;
    expect(Object.fromEntries(p)).toEqual({ keywords: '"Backend Engineer" OR "SRE"', location: 'Pune', f_TPR: 'r86400', sortBy: 'DD' });
  });
  it('treats remote as a way of working, and works with nothing set', () => {
    expect(new URL(linkedInSearchUrl(['SRE'], ['Remote'])).searchParams.get('f_WT')).toBe('2');
    expect(new URL(linkedInSearchUrl(['SRE'], ['Remote'])).searchParams.has('location')).toBe(false);
    expect(new URL(linkedInSearchUrl([], [])).searchParams.has('keywords')).toBe(false);
  });
});

describe('the list of jobs', () => {
  it('puts the best fit first, then the newest', async () => {
    expect(await titles({ leads: [lead(1, 'Accountant', 'A', 'Pune'), lead(2, 'Backend Engineer', 'B', 'Pune', 5), lead(3, 'Backend Engineer', 'C', 'Pune', 2)] })).toEqual(['Backend Engineer, C', 'Backend Engineer, B', 'Accountant, A']);
  });
  it('leaves out what was applied to, also under a city’s other name, and lists a role once', async () => {
    const leads = [lead(1, 'Backend Engineer', 'Acme', 'Bengaluru, Karnataka, India'), lead(2, 'Backend Engineer', 'Beta', 'Bangalore'), lead(3, 'Backend Engineer', 'Beta', 'Bengaluru'), lead(4, 'SRE', 'Gamma', 'Pune')];
    expect(await titles({ leads, sent: [sent('Backend Engineer', 'ACME', 'Bangalore'), sent('Other title', 'Gamma', 'Pune', view(4))] })).toEqual(['Backend Engineer, Beta']);
  });
  it('follows the user’s own rules only while "Only jobs that fit" is on', async () => {
    const leads = [lead(1, 'Backend Engineer', 'BadCo', 'Pune'), lead(2, 'Sales Engineer', 'B', 'Pune'), lead(3, 'Backend Engineer', 'Recent', 'Pune')];
    const earlier = [sent('Data Engineer', 'Recent', 'Pune', undefined, 3)];
    expect(await titles({ leads, sent: earlier })).toEqual([]);
    expect(await titles({ leads, sent: earlier, settings: { linkedinOnlyMatching: false } })).toHaveLength(3);
  });
  it('keeps jobs abroad only where a sponsor list names the employer for that country, and counts the rest', async () => {
    const leads = [lead(1, 'Backend Engineer', 'Monzo', 'London, UK'), lead(2, 'Backend Engineer', 'Tiny', 'Berlin, Germany'), lead(3, 'Backend Engineer', 'Wrongland', 'Berlin'), lead(4, 'Backend Engineer', 'Home', 'Pune'), lead(5, 'Backend Engineer', 'Somewhere', 'Remote')];
    const companies = [{ name: 'Monzo', sponsorCountries: ['united kingdom'] }, { name: 'Wrongland', sponsorCountries: ['united kingdom'] }];
    const r = await setup({ leads, companies }).svc.discover('u1', NOW);
    expect(Object.fromEntries(r.jobs.map((j) => [j.company, j.visa]))).toEqual({ Monzo: 'may_sponsor', Home: 'not_needed', Somewhere: null });
    expect(r.withoutVisa).toBe(2);
    const all = await setup({ leads, companies, prefs: { abroadIfSponsored: false } }).svc.discover('u1', NOW);
    expect(all.jobs.find((j) => j.company === 'Tiny')?.visa).toBe('unknown');
    expect(all.withoutVisa).toBe(0);
  });
  it('says which ones the company also lists on its own job board', async () => {
    const posting = { id: 'j1', title: 'Backend Engineer', location: 'Pune', url: 'https://jobs.lever.co/a/1', company: { name: 'A' } };
    const r = await setup({ leads: [lead(1, 'Backend Engineer', 'A', 'Pune'), lead(2, 'Backend Engineer', 'B', 'Pune')], postings: new Map([['1', posting]]) }).svc.discover('u1', NOW);
    expect(r.jobs.map((j) => j.companyPosting)).toEqual([{ title: 'Backend Engineer', location: 'Pune', url: 'https://jobs.lever.co/a/1' }, null]);
  });
  it('asks only for this user’s LinkedIn jobs, and says where to turn Easy Apply on', async () => {
    const { svc, leads, prisma } = setup();
    const r = await svc.discover('u1', NOW);
    expect(leads.list).toHaveBeenCalledWith('u1', 'linkedin');
    expect(prisma.application.findMany.mock.calls[0][0].where.userId).toBe('u1');
    expect(r).toMatchObject({ setupUrl: 'https://app.example.com/linkedin?tab=easy-apply&turn-on=1', easyApply: { code: 'off' } });
    expect(r.easyApply).not.toHaveProperty('rules');
  });
});

it('gives the extension the user’s skills and the employer’s sponsor countries for the open job', async () => {
  const { svc, prisma } = setup({ leads: [lead(1, 'Backend Engineer', 'Monzo', 'London, UK')], companies: [{ name: 'Monzo', sponsorCountries: ['united kingdom'] }] });
  const r = await svc.jobFacts('u1', { url: `${view(1)}?trk=x`, company: 'MONZO' }, NOW);
  expect(r.recentCompanies).toEqual([]);
  expect(r).toMatchObject({ profile: { roles: ['Backend Engineer'] }, home: ['india'], countries: ['united kingdom'], sponsorCountries: ['united kingdom'] });
  expect(r.profile?.skills).toEqual(expect.arrayContaining(['python', 'kafka']));
  expect(prisma.jobLead.findFirst.mock.calls[0][0].where).toEqual({ userId: 'u1', url: view(1) });
});

it('names the companies to pass by only while "Only jobs that fit" is on', async () => {
  const sentTo = [sent('SRE', 'Acme', 'Pune', undefined, 3)];
  const facts = async (settings?: object) => (await setup({ sent: sentTo, settings }).svc.jobFacts('u1', { url: view(1) }, NOW)).recentCompanies;
  expect(await facts()).toEqual(['Acme']);
  expect(await facts({ linkedinOnlyMatching: false })).toEqual([]);
});
