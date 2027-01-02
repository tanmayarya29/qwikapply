import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { plainCompany, SiteApplyService, toSite } from './site-apply.service';

const NOW = new Date('2026-12-26T10:00:00Z');
const JOB = { url: 'https://www.instahyre.com/job-12-dev-at-acme/', title: 'Backend Engineer', company: 'Acme', location: 'Work From Home' };

function setup(o: { settings?: object; mayUse?: boolean; row?: object | null; startedToday?: number; lastStart?: Date; app?: object; created?: boolean; concern?: string; why?: string } = {}) {
  const settings = {
    timezone: 'UTC', dailyCap: 20, paused: false, companyCooldownDays: 30, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [], mode: 'full_auto', perPlatformDailyCap: {},
    includeCompanies: [], excludeCompanies: ['BadCo'], includeKeywords: ['rust'], excludeKeywords: ['sales'], minMatchScore: 60, ...o.settings,
  };
  const prisma: any = {
    siteAccountSettings: { findUnique: vi.fn(async () => (o.mayUse === false ? null : { anySiteAt: NOW })) },
    siteApplying: { findUnique: vi.fn(async () => (o.row === undefined ? { onAt: NOW } : o.row)), upsert: vi.fn(async () => ({})) },
    application: {
      count: vi.fn(async () => o.startedToday ?? 0),
      findFirst: vi.fn(async ({ where }: any) => (where.siteApplyStartedAt && !where.id ? (o.lastStart ? { siteApplyStartedAt: o.lastStart } : null) : typeof where.id === 'string' ? { status: 'needs_input' } : null)),
      findFirstOrThrow: vi.fn(async () => ({ status: 'matched', submitAttemptedAt: null, ...o.app })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    jobListing: { updateMany: vi.fn(async () => ({ count: 1 })) },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    $executeRaw: vi.fn(async () => 0),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  const tasks: any = { saveJob: vi.fn(async () => ({ applicationId: 'a1', created: o.created ?? true })), reportResult: vi.fn(async () => ({ ok: true })) };
  const jobs: any = { concern: vi.fn(async () => (o.concern ? { reason: o.why ?? 'company', message: o.concern } : null)) };
  const audit: any = { record: vi.fn(async () => undefined) };
  const inbox: any = { createQuestionItem: vi.fn(async () => ({})) };
  const notifications: any = { notify: vi.fn(async () => undefined) };
  return { svc: new SiteApplyService(prisma, { get: async () => settings } as any, tasks, jobs, audit, inbox, notifications), prisma, tasks, audit, inbox, notifications };
}
const instahyre = async (o: Parameters<typeof setup>[0] = {}) => (await setup(o).svc.status('u1', NOW)).find((s) => s.site === 'instahyre')!;

describe('the switch', () => {
  it('needs the warning to be accepted, and an account that may use it', async () => {
    const { svc, prisma } = setup();
    await expect(svc.setEnabled('u1', 'instahyre', true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ mayUse: false }).svc.setEnabled('u1', 'instahyre', true, true)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.siteApplying.upsert).not.toHaveBeenCalled();
    await svc.setEnabled('u1', 'instahyre', true, true);
    expect(prisma.siteApplying.upsert.mock.calls[0][0].update).toEqual({ onAt: expect.any(Date) });
    await svc.setEnabled('u1', 'naukri', true, true);
    await svc.setEnabled('u1', 'foundit', true, true);
    expect(prisma.siteApplying.upsert).toHaveBeenCalledTimes(3);
  });
  it('turns off without conditions', async () => {
    const { svc, prisma } = setup({ mayUse: false });
    await svc.setEnabled('u1', 'instahyre', false);
    expect(prisma.siteApplying.upsert.mock.calls[0][0].update).toEqual({ onAt: null });
  });
  it('knows three sites', () => expect(() => toSite('linkedin')).toThrow(NotFoundException));
});

describe('when an application may start', () => {
  it.each([
    ['off', { row: null }],
    ['not theirs to use', { mayUse: false }],
    ['paused', { settings: { paused: true } }],
    ['held', { row: { onAt: NOW, holdUntil: new Date(NOW.getTime() + 1) } }],
    ['outside the hours', { settings: { activeHoursStart: 12, activeHoursEnd: 14 } }],
    ['the site’s custom limit', { startedToday: 10, settings: { dailyCap: 1000, perPlatformDailyCap: { instahyre: 10 } } }],
    ['the site’s max limit of 1000', { startedToday: 1000, settings: { dailyCap: 1000 } }],
    ['the user’s own limit', { startedToday: 3, settings: { dailyCap: 3 } }],
    ['too soon', { lastStart: new Date(NOW.getTime() - 60_000) }],
  ])('not when %s', async (_why, o) => {
    expect((await instahyre(o)).allowed).toBe(false);
    const { svc, tasks } = setup(o);
    await expect(svc.start('u1', 'instahyre', JOB, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tasks.saveJob).not.toHaveBeenCalled();
  });
  it('otherwise yes, up to 1000 a day', async () => {
    expect(await instahyre({ startedToday: 9, lastStart: new Date(NOW.getTime() - 300_000) })).toMatchObject({ allowed: true, reason: '' });
    expect(await instahyre({ startedToday: 250, settings: { dailyCap: 1000 }, lastStart: new Date(NOW.getTime() - 300_000) })).toMatchObject({ allowed: true, dailyLimit: 1000 });
  });
});

describe('start', () => {
  it('saves the job with its place, and counts it', async () => {
    const { svc, prisma } = setup();
    expect(await svc.start('u1', 'instahyre', JOB, NOW)).toEqual({ applicationId: 'a1' });
    expect(prisma.jobListing.updateMany.mock.calls[0][0].data).toMatchObject({ location: 'Work From Home', countries: ['india'] });
    expect(prisma.application.update.mock.calls[0][0].data).toMatchObject({ siteApplyStartedAt: NOW });
  });
  it('takes that site’s pages only, keeps excluded companies blocked on Instahyre, and skips keyword blocks on Instahyre', async () => {
    const { svc } = setup();
    await expect(svc.start('u1', 'instahyre', { ...JOB, url: 'https://example.com/job-12/' }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.start('u1', 'instahyre', { ...JOB, company: 'BadCo' }, NOW)).rejects.toThrow(/excluded companies/);
    expect(await svc.start('u1', 'instahyre', { ...JOB, title: 'Sales Engineer' }, NOW)).toEqual({ applicationId: 'a1' });
  });
  it('never sends the same role twice, past the company limit, or abroad without a sponsor, on Instahyre either', async () => {
    for (const why of ['same_job', 'company', 'visa']) {
      const { svc, prisma } = setup({ concern: 'not this one', why });
      await expect(svc.start('u1', 'instahyre', JOB, NOW)).rejects.toThrow('not this one');
      expect(prisma.application.update).not.toHaveBeenCalled();
    }
    expect(await setup({ concern: 'no country', why: 'country' }).svc.start('u1', 'instahyre', JOB, NOW)).toEqual({ applicationId: 'a1' });
  });
  it('still enforces one-per-company concern on Naukri and Foundit', async () => {
    const naukriJob = { url: 'https://www.naukri.com/job-listings-backend-12', title: 'Backend Engineer', company: 'Acme', location: 'Pune' };
    const fresh = setup({ concern: 'one per company' });
    await expect(fresh.svc.start('u1', 'naukri', naukriJob, NOW)).rejects.toThrow('one per company');
    expect(fresh.prisma.application.deleteMany).toHaveBeenCalled();
    const had = setup({ concern: 'one per company', created: false });
    await expect(had.svc.start('u1', 'naukri', naukriJob, NOW)).rejects.toThrow('one per company');
    expect(had.prisma.application.deleteMany).not.toHaveBeenCalled();
  });
  it.each([[{ status: 'submitted' }], [{ status: 'applying' }], [{ submitAttemptedAt: NOW }]])('refuses %o', async (app) => {
    await expect(setup({ app }).svc.start('u1', 'instahyre', JOB, NOW)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('sending and what came of it', () => {
  it('gives the attempt once', async () => {
    const { svc, prisma } = setup();
    prisma.application.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.claimSubmit('u1', 'instahyre', 'a1', NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.application.updateMany.mock.calls[0][0].where).toMatchObject({ userId: 'u1', submitAttemptedAt: null });
  });
  it('holds for a day at a warning, and tells the user', async () => {
    const { svc, prisma, notifications } = setup();
    await svc.report('u1', 'instahyre', 'a1', { outcome: 'stopped', reason: 'warning' }, NOW);
    expect(prisma.siteApplying.upsert.mock.calls[0][0].update.holdUntil).toEqual(new Date(NOW.getTime() + 86_400_000));
    expect(notifications.notify).toHaveBeenCalled();
    expect(prisma.application.updateMany).not.toHaveBeenCalled(); // it may have gone out: never again
  });
  it('asks the user what it could not answer, and gives the attempt back', async () => {
    const { svc, prisma, inbox } = setup();
    const questions = [{ key: 'q', label: 'Notice period?', fieldType: 'text', required: false }] as never;
    await svc.report('u1', 'instahyre', 'a1', { outcome: 'stopped', reason: 'question_unanswered', questions }, NOW);
    expect(inbox.createQuestionItem).toHaveBeenCalledWith('u1', 'a1', questions);
    expect(prisma.application.updateMany.mock.calls[0][0].data).toEqual({ submitAttemptedAt: null });
  });
  it('records what was sent', async () => {
    const { svc, tasks } = setup();
    await svc.report('u1', 'instahyre', 'a1', { outcome: 'submitted' }, NOW);
    expect(tasks.reportResult).toHaveBeenCalledWith('u1', 'a1', 'submitted');
  });
  it('dates one found later in the site’s own list to the day it went out, and sends no news of it', async () => {
    const { svc, prisma, tasks } = setup();
    const sentAt = new Date(NOW.getTime() - 3 * 86_400_000);
    prisma.application.findFirst.mockResolvedValueOnce({ status: 'needs_input', submitAttemptedAt: sentAt, siteApplyStartedAt: sentAt });
    await svc.report('u1', 'instahyre', 'a1', { outcome: 'submitted' }, NOW);
    expect(prisma.application.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'submitted', appliedAt: sentAt });
    expect(tasks.reportResult).not.toHaveBeenCalled();
  });
  it('gives the attempt back when the site shows no application', async () => {
    const { svc, prisma } = setup();
    await svc.report('u1', 'naukri', 'a1', { outcome: 'stopped', reason: 'not_sent' }, NOW);
    expect(prisma.application.updateMany.mock.calls[0][0].data).toEqual({ submitAttemptedAt: null });
  });
  it('lists what is unfinished, and leaves a job to the user after three starts', async () => {
    const { svc, prisma } = setup();
    const row = (id: string, pressed: boolean, starts: number) => ({ id, submitAttemptedAt: pressed ? NOW : null, job: { url: `https://x/${id}`, title: 'T', platform: 'naukri', company: { name: 'Acme' } }, timeline: Array(starts).fill({ id: 't' }) });
    prisma.application.findMany = vi.fn(async () => [row('a', true, 3), row('b', false, 1), row('c', false, 3)]);
    expect((await svc['unfinished']('u1', NOW)).map((u) => [u.applicationId, u.pressed])).toEqual([['a', true], ['b', false]]);
  });
  it('takes the rating and badge off a company’s name', () => {
    expect(['Acme Soft4.512 Reviews', 'Big (bigco)3.24.7K Reviews', 'Opt4.09.6K ReviewsEmployees\' choice', 'Oak LabsFeatured staffing consultancy', 'Web3 Labs'].map(plainCompany)).toEqual(['Acme Soft', 'Big (bigco)', 'Opt', 'Oak Labs', 'Web3 Labs']);
  });
});
