import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AtsRegistry } from '../ats/ats.registry';
import { LinkedInCompanyApplyService } from './linkedin-company-apply.service';

const JOB = 'https://www.linkedin.com/jobs/view/4000000001/';
const LEVER = 'https://jobs.lever.co/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/apply?lever-source=LinkedIn';

function setup(o: { posting?: { id: string } | null; settings?: object; mine?: number; today?: number } = {}) {
  const prisma: any = {
    applicationTimeline: { count: vi.fn(async () => o.today ?? 0) },
    application: { count: vi.fn(async ({ where }: any) => (where.OR ? (o.mine ?? 0) : 0)), update: vi.fn(async () => ({})), findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({ id: 'a1' })) },
    jobListing: { findUniqueOrThrow: vi.fn(async () => ({ title: 'Backend Engineer', description: 'Python' })) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Python'] }, rawText: '' })) },
    jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['Backend Engineer'] })) },
    featureSwitch: { findUnique: vi.fn(async () => ({ enabled: true })) },
  };
  const discovery: any = { addPosting: vi.fn(async () => (o.posting === undefined ? { id: 'j1' } : o.posting)) };
  const jobs: any = { apply: vi.fn(async () => ({})) };
  const settings = { linkedinApplyEnabled: true, linkedinConsentAt: new Date(), linkedinAutoAt: new Date(), paused: false, pausedAgents: [] as string[], linkedinHoldUntil: null as Date | null, activeHoursStart: 0, activeHoursEnd: 24, timezone: 'UTC', excludeCompanies: ['BadCo'], companyCooldownDays: 30, ...o.settings };
  const tasks: any = { saveJob: vi.fn(async () => ({ applicationId: 'k1', created: true })) };
  const inbox: any = { createItem: vi.fn(async () => ({})) };
  return { prisma, discovery, jobs, tasks, inbox, svc: new LinkedInCompanyApplyService(prisma, new AtsRegistry(), discovery, jobs, { get: vi.fn(async () => settings) } as any, tasks, inbox) };
}

describe('which company sites the app can apply on', () => {
  it.each([
    [LEVER, true],
    ['https://job-boards.greenhouse.io/acme/jobs/4759115005?gh_src=x', true],
    ['https://jobs.lever.co/acme', false], // the whole board, not one job
    ['https://acme.wd5.myworkdayjobs.com/careers/job/1', false],
    ['https://jobs.lever.co.evil.test/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0', false],
    [undefined, false],
  ])('%s: %s', (url, can) => expect(setup().svc.canApply(url)).toBe(can));
});

describe('"Apply for me" on a LinkedIn job', () => {
  it('stores the company’s posting and applies to it under the usual rules', async () => {
    const { svc, discovery, jobs, prisma } = setup();
    expect(await svc.apply('u1', { url: JOB, applyUrl: LEVER, company: 'Acme' })).toEqual({ applicationId: 'a1' });
    expect(discovery.addPosting).toHaveBeenCalledWith(LEVER, 'Acme', expect.any(Date));
    expect(prisma.application.upsert.mock.calls[0][0].create).toMatchObject({ userId: 'u1', jobId: 'j1', status: 'matched' });
    expect(jobs.apply).toHaveBeenCalledWith('u1', 'a1'); // never "anyway"
  });
  it('refuses other sites, pages that are not a LinkedIn job, and closed jobs', async () => {
    const { svc, discovery } = setup();
    await expect(svc.apply('u1', { url: JOB, applyUrl: 'https://careers.example.com/1' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.apply('u1', { url: 'https://example.com/', applyUrl: LEVER })).rejects.toBeInstanceOf(BadRequestException);
    expect(discovery.addPosting).not.toHaveBeenCalled();
    const closed = setup({ posting: null });
    await expect(closed.svc.apply('u1', { url: JOB, applyUrl: LEVER })).rejects.toBeInstanceOf(NotFoundException);
    expect(closed.jobs.apply).not.toHaveBeenCalled();
  });
});

describe('jobs the extension finds by itself', () => {
  const found = { url: JOB, applyUrl: 'https://careers.acme.example/jobs/1?utm_source=LinkedIn&step=2', title: 'Backend Engineer', company: 'Acme', location: 'Bengaluru (On-site)', score: 82, reason: 'Python' };
  it('applies only while that is on, and never at a company the user keeps out', async () => {
    const own = { url: JOB, applyUrl: LEVER, company: 'Acme', auto: true };
    await expect(setup({ settings: { linkedinAutoAt: null } }).svc.apply('u1', own)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup().svc.apply('u1', { ...own, company: 'BadCo Inc.' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(await setup().svc.apply('u1', own)).toEqual({ applicationId: 'a1' });
    await expect(setup({ settings: { pausedAgents: ['linkedin'] } }).svc.apply('u1', own)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ settings: { linkedinHoldUntil: new Date(Date.now() + 60_000) } }).svc.apply('u1', own)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ settings: { linkedinAutoAt: null } }).svc.keep('u1', found)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('puts a job on a site we may not submit on in the list to finish', async () => {
    const { svc, tasks, inbox, prisma, jobs } = setup();
    expect(await svc.keep('u1', found)).toEqual({ applicationId: 'k1' });
    expect(tasks.saveJob.mock.calls[0][1]).toMatchObject({ url: 'https://careers.acme.example/jobs/1?step=2', countries: ['india'], fit: { score: 82, reason: 'Python' } });
    expect(prisma.application.update.mock.calls[0][0].data).toEqual({ status: 'needs_input', lastError: 'requires_extension' });
    expect(inbox.createItem.mock.calls[0][1]).toMatchObject({ kind: 'login', payload: { reason: 'site_not_allowed' } });
    expect(jobs.apply).not.toHaveBeenCalled();
  });
  it('leaves out what the user has, poor fits, sites that ban tools, and more than a day’s worth', async () => {
    const kept = async (o: Parameters<typeof setup>[0], dto: object = {}) => (await setup(o).svc.keep('u1', { ...found, ...dto })).applicationId;
    expect(await kept({ mine: 1 })).toBeNull();
    expect(await kept({ today: 1000 })).toBeNull();
    expect(await kept({}, { score: 40 })).toBeNull();
    expect(await kept({}, { applyUrl: 'https://www.naukri.com/job-1' })).toBeNull();
  });
});
