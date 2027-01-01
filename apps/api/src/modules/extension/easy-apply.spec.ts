import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EasyApplyService, HOLD_MS } from './easy-apply.service';

const NOW = new Date('2026-12-24T10:00:00Z');
const JOB = { url: 'https://www.linkedin.com/jobs/view/4012345678/?trk=x', title: 'Backend Engineer', company: 'Acme' };

function setup(o: { settings?: object; on?: boolean; startedToday?: number; lastStart?: Date | null; lastApplied?: Date | null; app?: object } = {}) {
  const settings = {
    timezone: 'UTC', dailyCap: 20, linkedinApplyEnabled: true, linkedinConsentAt: NOW, linkedinHoldUntil: null, linkedinDailyCap: 10,
    linkedinMinGapSeconds: 240, linkedinOnlyMatching: true, companyCooldownDays: 30, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [],
    mode: 'review', perPlatformDailyCap: {}, includeCompanies: [], excludeCompanies: ['BadCo'], includeKeywords: ['rust'], excludeKeywords: ['sales'], ...o.settings,
  };
  const prisma: any = {
    featureSwitch: {
      findUnique: vi.fn(async () => (o.on === undefined ? null : { enabled: o.on, updatedAt: NOW })),
      upsert: vi.fn(async ({ create }: any) => ({ ...create, updatedAt: NOW })),
    },
    jobPreference: { findUnique: vi.fn(async () => ({ maxYearsRequired: 3, graduationYears: [2025] })) },
    autopilotSettings: { update: vi.fn(async () => ({})) },
    application: {
      count: vi.fn(async () => o.startedToday ?? 0),
      findFirst: vi.fn(async ({ where }: any) => {
        if (where.appliedAt) return o.lastApplied ? { appliedAt: o.lastApplied } : null;
        if (where.job) return null;
        if (where.id && typeof where.id === 'string') return o.app === undefined ? { status: 'needs_input' } : o.app;
        return o.lastStart ? { easyApplyStartedAt: o.lastStart } : null;
      }),
      findFirstOrThrow: vi.fn(async () => ({ status: 'matched', submitAttemptedAt: null, ...o.app })),
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
    },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    $executeRaw: vi.fn(async () => 0),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  const tasks: any = { saveJob: vi.fn(async () => ({ applicationId: 'a1' })), reportResult: vi.fn(async () => ({ ok: true })) };
  const audit: any = { record: vi.fn(async () => undefined) };
  const inbox: any = { createQuestionItem: vi.fn(async () => ({})) };
  const notifications: any = { notify: vi.fn(async () => undefined) };
  const svc = new EasyApplyService(prisma, { get: vi.fn(async () => settings) } as any, tasks, audit, inbox, notifications);
  return { svc, prisma, tasks, audit, inbox, notifications };
}

describe('turning Easy Apply on', () => {
  it('needs the warning to be accepted, and records when', async () => {
    const { svc, prisma, audit } = setup();
    await expect(svc.setEnabled('u1', true)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.autopilotSettings.update).not.toHaveBeenCalled();
    await svc.setEnabled('u1', true, true);
    expect(prisma.autopilotSettings.update.mock.calls[0][0].data).toMatchObject({ linkedinApplyEnabled: true, linkedinConsentAt: expect.any(Date) });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'easy_apply.on' }));
  });
  it('turning it off needs nothing and withdraws the consent', async () => {
    const { svc, prisma } = setup();
    await svc.setEnabled('u1', false);
    expect(prisma.autopilotSettings.update.mock.calls[0][0].data).toEqual({ linkedinApplyEnabled: false, linkedinConsentAt: null, linkedinAutoAt: null, linkedinReachAt: null });
  });
});

describe('what it did by itself', () => {
  it('keeps the last run and gives it back with the state', async () => {
    const { svc, prisma } = setup();
    await svc.lastRun('u1', { jobs: [{ title: 'Backend Engineer', company: 'Acme', why: 'Sent.' }] }, NOW);
    const { linkedinLastRun } = prisma.autopilotSettings.update.mock.calls[0][0].data;
    expect(linkedinLastRun).toMatchObject({ at: NOW.toISOString(), jobs: [{ why: 'Sent.' }] });
    expect((await setup({ settings: { linkedinLastRun } }).svc.status('u1', NOW)).lastRun).toEqual(linkedinLastRun);
    expect((await setup().svc.status('u1', NOW)).lastRun).toBeNull();
  });
});

describe('when it may start', () => {
  it.each([
    ['stopped_for_everyone', { on: false }],
    ['off', { settings: { linkedinApplyEnabled: false } }],
    ['off', { settings: { linkedinConsentAt: null } }],
    ['held', { settings: { linkedinHoldUntil: new Date(NOW.getTime() + 1000) } }],
    ['daily_limit', { startedToday: 10 }],
    ['daily_limit', { startedToday: 4, settings: { dailyCap: 4 } }],
    ['too_soon', { lastStart: new Date(NOW.getTime() - 60_000) }],
  ])('%s', async (code, o) => {
    const { svc, tasks } = setup(o);
    expect(await svc.status('u1', NOW)).toMatchObject({ allowed: false, code });
    await expect(svc.start('u1', JOB, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tasks.saveJob).not.toHaveBeenCalled(); // a refused start leaves no trace
  });
  it('is allowed otherwise, with the rules the browser checks', async () => {
    const s = await setup({ on: true, startedToday: 9, lastStart: new Date(NOW.getTime() - 241_000), settings: { linkedinHoldUntil: new Date(NOW.getTime() - 1) } }).svc.status('u1', NOW);
    expect(s).toMatchObject({ allowed: true, code: 'ok', rules: { excludeKeywords: ['sales'], includeKeywords: ['rust'], maxYearsRequired: 3, graduationYears: [2025] } });
    expect((await setup({ settings: { linkedinOnlyMatching: false } }).svc.status('u1', NOW)).rules).toBeNull();
  });
});

describe('start', () => {
  it('saves the job under its plain address and checks the limits again under a lock', async () => {
    const { svc, prisma, tasks } = setup();
    expect(await svc.start('u1', JOB, NOW)).toEqual({ applicationId: 'a1' });
    expect(tasks.saveJob).toHaveBeenCalledWith('u1', { url: 'https://www.linkedin.com/jobs/view/4012345678/', title: 'Backend Engineer', company: 'Acme' });
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.application.count).toHaveBeenCalledTimes(2);
    expect(prisma.application.count.mock.calls[1][0].where).toMatchObject({ id: { not: 'a1' } }); // carrying on with a1 is not a second start
    expect(prisma.application.update.mock.calls[0][0].data).toMatchObject({ easyApplyStartedAt: NOW });
  });
  it('takes LinkedIn job pages only', async () => {
    const { svc } = setup();
    for (const url of ['https://example.com/jobs/view/4012345678/', 'https://www.linkedin.com/in/someone/']) {
      await expect(svc.start('u1', { url }, NOW)).rejects.toBeInstanceOf(BadRequestException);
    }
  });
  it('refuses jobs outside the user\'s own rules, unless they turned that off', async () => {
    await expect(setup().svc.start('u1', { ...JOB, company: 'BadCo' }, NOW)).rejects.toThrow(/excluded companies/);
    await expect(setup().svc.start('u1', { ...JOB, title: 'Sales Engineer' }, NOW)).rejects.toThrow(/sales/);
    await expect(setup({ lastApplied: new Date(NOW.getTime() - 86_400_000) }).svc.start('u1', JOB, NOW)).rejects.toThrow(/recently/);
    await expect(setup({ settings: { linkedinOnlyMatching: false } }).svc.start('u1', { ...JOB, company: 'BadCo' }, NOW)).resolves.toBeTruthy();
  });
  it.each([[{ status: 'submitted' }], [{ status: 'applying' }], [{ submitAttemptedAt: NOW }]])('refuses %o', async (app) => {
    const { svc, prisma } = setup({ app });
    await expect(svc.start('u1', JOB, NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.application.update).not.toHaveBeenCalled();
  });
});

describe('report', () => {
  it.each(['captcha', 'warning'] as const)('%s rests Easy Apply for a day', async (reason) => {
    const { svc, prisma, audit, notifications } = setup();
    await svc.report('u1', 'a1', { outcome: 'stopped', reason }, NOW);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(prisma.autopilotSettings.update.mock.calls[0][0].data).toEqual({ linkedinHoldUntil: new Date(NOW.getTime() + HOLD_MS) });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'easy_apply.held' }));
  });
  it('an open question or a filled form only leaves a note', async () => {
    const { svc, prisma, tasks } = setup();
    await svc.report('u1', 'a1', { outcome: 'stopped', reason: 'question_unanswered' }, NOW);
    await svc.report('u1', 'a1', { outcome: 'ready' }, NOW);
    expect(prisma.autopilotSettings.update).not.toHaveBeenCalled();
    expect(tasks.reportResult).not.toHaveBeenCalled();
    expect(prisma.applicationTimeline.create).toHaveBeenCalledTimes(2);
  });
  it('records what the user submitted, and only for a form that was started', async () => {
    const { svc, tasks } = setup();
    await svc.report('u1', 'a1', { outcome: 'submitted' }, NOW);
    expect(tasks.reportResult).toHaveBeenCalledWith('u1', 'a1', 'submitted');
    await expect(setup({ app: null as any }).svc.report('u1', 'a1', { outcome: 'submitted' }, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('the switch for everyone', () => {
  it('is on until an admin turns it off, and the change is recorded', async () => {
    const { svc, audit } = setup();
    expect(await svc.getSwitch()).toMatchObject({ enabled: true });
    expect(await svc.setSwitch('admin1', false)).toMatchObject({ enabled: false });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actor: 'admin:admin1', action: 'admin.easy_apply_switch', meta: { enabled: false } }));
  });
});

it('does not hold the job the user has open back for its own start', async () => {
  const { svc, prisma } = setup({ on: true, startedToday: 0 });
  prisma.application.findFirst.mockImplementation(async ({ where }: any) => (where.job ? { id: 'a1' } : where.id?.not === 'a1' ? null : { easyApplyStartedAt: new Date(NOW.getTime() - 1000) }));
  expect(await svc.status('u1', NOW)).toMatchObject({ allowed: false, code: 'too_soon' });
  expect(await svc.status('u1', NOW, 'https://www.linkedin.com/jobs/view/4012345678/')).toMatchObject({ allowed: true });
});

describe('applying by itself', () => {
  const auto = { linkedinAutoAt: NOW, paused: false };
  it('needs Easy Apply and a warning of its own', async () => {
    const { svc, prisma, audit } = setup();
    await expect(svc.setAuto('u1', true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ settings: { linkedinApplyEnabled: false } }).svc.setAuto('u1', true, true)).rejects.toThrow(/Easy Apply first/);
    await svc.setAuto('u1', true, true);
    expect(prisma.autopilotSettings.update).toHaveBeenCalledTimes(1);
    expect(prisma.autopilotSettings.update.mock.calls[0][0].data).toEqual({ linkedinAutoAt: expect.any(Date) });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'easy_apply.auto_on' }));
  });
  it('opens a job only when it is on, allowed, inside the hours and not paused', async () => {
    const now = async (o: object) => (await setup(o).svc.status('u1', NOW)).autoNow;
    expect(await now({ settings: { ...auto, activeDays: [1, 2, 3, 4, 5, 6, 7] } })).toBe(true);
    for (const settings of [{}, { ...auto, paused: true }, { ...auto, activeHoursStart: 11 }, { ...auto, linkedinApplyEnabled: false }, { ...auto, linkedinHoldUntil: new Date(NOW.getTime() + 1) }]) {
      expect(await now({ settings: { activeDays: [1, 2, 3, 4, 5, 6, 7], ...settings } })).toBe(false);
    }
    expect(await now({ startedToday: 10, settings: { ...auto, activeDays: [1, 2, 3, 4, 5, 6, 7] } })).toBe(false);
  });
  it('gives one attempt to press Submit, and none when it is off or resting', async () => {
    const { svc, prisma } = setup({ settings: auto });
    await svc.claimSubmit('u1', 'a1', NOW);
    expect(prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'a1', userId: 'u1', submitAttemptedAt: null }, data: { submitAttemptedAt: NOW } });
    prisma.application.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.claimSubmit('u1', 'a1', NOW)).rejects.toBeInstanceOf(ConflictException);
    for (const o of [{}, { on: false, settings: auto }, { settings: { ...auto, linkedinHoldUntil: new Date(NOW.getTime() + 1) } }]) {
      const s = setup(o);
      await expect(s.svc.claimSubmit('u1', 'a1', NOW)).rejects.toBeInstanceOf(ForbiddenException);
      expect(s.prisma.application.updateMany).not.toHaveBeenCalled();
    }
  });
  it('asks what it could not answer in the Inbox, and comes back once that is answered', async () => {
    const q = [{ key: 'k', label: 'Current salary?', fieldType: 'text' as const, required: true }];
    const { svc, prisma, inbox } = setup({ settings: { ...auto, activeDays: [1, 2, 3, 4, 5, 6, 7] } });
    await svc.report('u1', 'a1', { outcome: 'stopped', reason: 'question_unanswered', questions: q }, NOW);
    expect(inbox.createQuestionItem).toHaveBeenCalledWith('u1', 'a1', q);
    inbox.createQuestionItem.mockRejectedValue(new BadRequestException()); // only a signature: nothing to ask
    await expect(svc.report('u1', 'a1', { outcome: 'stopped', reason: 'question_unanswered', questions: q }, NOW)).resolves.toEqual({ ok: true });

    const url = 'https://www.linkedin.com/jobs/view/4012345678/';
    const app = (resolvedAt: number) => [{ easyApplyStartedAt: NOW, job: { url }, inboxItems: [{ resolvedAt: new Date(NOW.getTime() + resolvedAt) }] }];
    prisma.application.findMany.mockResolvedValue(app(1000));
    expect((await svc.status('u1', NOW)).retryUrl).toBe(url);
    prisma.application.findMany.mockResolvedValue(app(-1000)); // tried since
    expect((await svc.status('u1', NOW)).retryUrl).toBeNull();
  });
});
