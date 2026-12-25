import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AtsRegistry } from '../ats/ats.registry';
import { LinkedInCompanyApplyService } from './linkedin-company-apply.service';

const JOB = 'https://www.linkedin.com/jobs/view/4000000001/';
const LEVER = 'https://jobs.lever.co/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/apply?lever-source=LinkedIn';

function setup(o: { posting?: { id: string } | null } = {}) {
  const prisma: any = {
    application: { findUnique: vi.fn(async () => null), upsert: vi.fn(async () => ({ id: 'a1' })) },
    jobListing: { findUniqueOrThrow: vi.fn(async () => ({ title: 'Backend Engineer', description: 'Python' })) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Python'] }, rawText: '' })) },
    jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['Backend Engineer'] })) },
  };
  const discovery: any = { addPosting: vi.fn(async () => (o.posting === undefined ? { id: 'j1' } : o.posting)) };
  const jobs: any = { apply: vi.fn(async () => ({})) };
  return { prisma, discovery, jobs, svc: new LinkedInCompanyApplyService(prisma, new AtsRegistry(), discovery, jobs) };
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
