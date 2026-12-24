import { describe, it, expect, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { JobsService } from './jobs.service';

const JOB = { countries: [], remote: false, company: {} };

function setup() {
  const prisma: any = {
    application: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    jobPreference: { findUnique: vi.fn(async (): Promise<any> => null) },
    applicationProfile: { findUnique: vi.fn(async () => ({ country: 'India' })) },
  };
  const applications: any = { enqueueApply: vi.fn().mockResolvedValue({ jobId: 'a1', platform: 'greenhouse' }) };
  return { svc: new JobsService(prisma, applications), prisma, applications };
}

describe('JobsService.feed', () => {
  it('is scoped to the user, sorted by score desc, excludes unscored rows', async () => {
    const { svc, prisma } = setup();
    await svc.feed('u1', { minScore: 70 });
    const a = prisma.application.findMany.mock.calls[0][0];
    expect(a.where).toEqual({ userId: 'u1', archivedAt: null, status: 'matched', matchScore: { gte: 70 } });
    expect(a.orderBy).toEqual([{ matchScore: 'desc' }, { id: 'asc' }]);
    expect(a.take).toBe(21);
  });

  it('paginates with a cursor and returns nextCursor', async () => {
    const { svc, prisma } = setup();
    prisma.application.findMany.mockResolvedValue([{ id: 'a', job: JOB }, { id: 'b', job: JOB }, { id: 'c', job: JOB }]);
    const res = await svc.feed('u1', { limit: 2, cursor: 'z', status: 'skipped' });
    const a = prisma.application.findMany.mock.calls[0][0];
    expect(a.cursor).toEqual({ id: 'z' });
    expect(a.skip).toBe(1);
    expect(a.where.status).toBe('skipped');
    expect(res.items.map((i: any) => i.id)).toEqual(['a', 'b']);
    expect(res.nextCursor).toBe('b');
  });
});

describe('JobsService.feed job detail', () => {
  it('selects the full posting fields and normalizes requirements', async () => {
    const { svc, prisma } = setup();
    prisma.application.findMany.mockResolvedValue([{ id: 'a', job: { ...JOB, id: 'j', requirements: ['Go', 3, null] } }]);
    const res = await svc.feed('u1');
    const sel = prisma.application.findMany.mock.calls[0][0].select.job.select;
    expect(sel).toMatchObject({ description: true, requirements: true, salary: true, jobType: true });
    expect(res.items[0].job.requirements).toEqual(['Go']);
  });
});

describe('JobsService.skip', () => {
  it('only transitions the caller\'s matched applications', async () => {
    const { svc, prisma } = setup();
    prisma.application.updateMany.mockResolvedValue({ count: 1 });
    await svc.skip('u1', 'a1');
    expect(prisma.application.updateMany).toHaveBeenCalledWith({ where: { id: 'a1', userId: 'u1', status: 'matched' }, data: { status: 'skipped', stateMachineState: 'skipped', lastError: 'skipped_by_user', nextRetryAt: null } });
  });
  it('404s another user\'s application and 409s a non-matched one', async () => {
    const { svc, prisma } = setup();
    prisma.application.updateMany.mockResolvedValue({ count: 0 });
    prisma.application.findFirst.mockResolvedValueOnce(null);
    await expect(svc.skip('u1', 'other')).rejects.toBeInstanceOf(NotFoundException);
    prisma.application.findFirst.mockResolvedValueOnce({ status: 'applying' });
    await expect(svc.skip('u1', 'a2')).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('JobsService.apply', () => {
  it('delegates to enqueueApply scoped by user', async () => {
    const { svc, applications } = setup();
    await svc.apply('u1', 'a1');
    expect(applications.enqueueApply).toHaveBeenCalledWith('a1', 'u1', { userInitiated: true });
  });
});

describe('JobsService.feed: abroad and remote', () => {
  const where = async (q: any) => {
    const { svc, prisma } = setup();
    await svc.feed('u1', q);
    return prisma.application.findMany.mock.calls[0][0].where.job.AND;
  };
  it('leaves out jobs at home, and jobs whose post rules a visa out', async () => {
    const [visa] = await where({ visa: 'likely' });
    expect(visa.NOT).toEqual({ countries: { hasSome: ['india', 'worldwide'] } });
    expect(visa.OR).toContainEqual({
      OR: [{ sponsorship: null }, { sponsorship: 'relocation' }], countries: { has: 'united kingdom' }, company: { sponsorCountries: { has: 'united kingdom' } },
    });
    expect((await where({ visa: 'stated' }))[0].sponsorship).toBe('offered');
  });
  it('hides jobs abroad without a visa once the user asked for that, unless their country is unknown', async () => {
    const { svc, prisma } = setup();
    prisma.jobPreference.findUnique.mockResolvedValue({ abroadIfSponsored: true });
    await svc.feed('u1');
    const { job } = prisma.application.findMany.mock.calls[0][0].where;
    expect(job.AND[0].OR).toEqual(expect.arrayContaining([{ countries: { isEmpty: true } }, { countries: { hasSome: ['india', 'worldwide'] } }, { sponsorship: 'offered' }]));
    prisma.applicationProfile.findUnique.mockResolvedValue({ country: null });
    await svc.feed('u1');
    expect(prisma.application.findMany.mock.calls[1][0].where).not.toHaveProperty('job');
  });
  it('remote means the post says the user’s country, or anywhere', async () => {
    expect(await where({ remote: 'open' })).toEqual([{ remote: true, countries: { hasSome: ['india', 'worldwide'] } }]);
  });
});

describe('JobsService: newly posted jobs', () => {
  it('keeps only open jobs with a company date inside the window, newest first when asked', async () => {
    const { svc, prisma } = setup();
    await svc.feed('u1', { postedWithin: 'day', sort: 'newest' });
    const a = prisma.application.findMany.mock.calls[0][0];
    expect(a.where.job.isActive).toBe(true);
    expect(Math.abs(Date.now() - 86_400_000 - a.where.job.postedAt.gte.getTime())).toBeLessThan(5000);
    expect(a.orderBy[0]).toEqual({ job: { postedAt: { sort: 'desc', nulls: 'last' } } });
  });
  it('freshness reports the last finished check, never a failed or stuck one', async () => {
    const { svc, prisma } = setup();
    prisma.application.count = vi.fn(async () => 3);
    const now = new Date();
    prisma.scheduledJob = { findUnique: vi.fn(async () => ({ startedAt: now, finishedAt: now, ok: true })) };
    expect(await svc.freshness('u1')).toEqual({ lastCheckedAt: now, checking: false, newToday: 3 });
    prisma.scheduledJob.findUnique.mockResolvedValue({ startedAt: now, finishedAt: now, ok: false });
    expect(await svc.freshness('u1')).toMatchObject({ lastCheckedAt: null, checking: false });
    prisma.scheduledJob.findUnique.mockResolvedValue({ startedAt: new Date(now.getTime() - 2 * 3600_000), finishedAt: null, ok: null });
    expect(await svc.freshness('u1')).toMatchObject({ lastCheckedAt: null, checking: false });
  });
});

describe('JobsService.searchJobs', () => {
  it('needs every word to match the title, company or place, and only looks at open jobs', async () => {
    const { prisma, svc } = setup();
    prisma.jobListing = { findMany: vi.fn(async () => [{ id: 'j1', title: 'Go Engineer', company: { name: 'Acme' } }]) };
    expect(await svc.searchJobs(' go  acme ')).toMatchObject([{ id: 'j1', companyName: 'Acme' }]);
    const { where } = prisma.jobListing.findMany.mock.calls[0][0];
    expect(where.isActive).toBe(true);
    expect(where.AND.map((x: any) => x.OR[0].title.contains)).toEqual(['go', 'acme']);
    expect(await svc.searchJobs('  ')).toEqual([]);
    expect(await svc.searchJobs(undefined)).toEqual([]);
  });
});
