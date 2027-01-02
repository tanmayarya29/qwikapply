import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ApplicationsService, MANUAL_STATUSES } from './applications.service';

function setup(app: any, existingJob: any = null) {
  const prisma: any = {
    application: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      count: vi.fn(async () => 0),
      findFirst: vi.fn().mockResolvedValue(app),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({ ...app, job: { company: {} } }),
    },
    autopilotSettings: { findUnique: vi.fn(async (): Promise<any> => ({ companyCooldownDays: 30 })) },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    automationLog: { create: vi.fn() },
  };
  const queue: any = {
    getJob: vi.fn().mockResolvedValue(existingJob),
    add: vi.fn().mockResolvedValue({ id: app?.id }),
  };
  const events: any = { sendToUser: vi.fn() };
  const ephemeral: any = { acquireLock: vi.fn().mockResolvedValue(true) };
  const svc = new ApplicationsService(prisma, events, {} as any, queue, ephemeral, {} as any);
  return { svc, prisma, queue, events, ephemeral };
}

const baseApp = (over: any = {}) => ({
  id: 'app-1',
  userId: 'u1',
  status: 'matched',
  appliedAt: null,
  submitAttemptedAt: null,
  updatedAt: new Date(),
  job: { platform: 'greenhouse', title: 'Eng' },
  ...over,
});

describe('ApplicationsService.enqueueApply', () => {
  beforeEach(() => vi.clearAllMocks());

  it('enqueues with jobId = applicationId, attempts 1 and sets status queued', async () => {
    const { svc, prisma, queue } = setup(baseApp());
    const res = await svc.enqueueApply('app-1', 'u1');

    expect(queue.add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = queue.add.mock.calls[0];
    expect(name).toBe('apply');
    expect(data).toEqual({ applicationId: 'app-1', userId: 'u1', platform: 'greenhouse' });
    expect(opts).toMatchObject({ jobId: 'app-1', attempts: 1, removeOnComplete: 1000, removeOnFail: 5000 });
    expect(prisma.application.updateMany.mock.calls[0][0].data.status).toBe('queued');
    expect(res).toEqual({ jobId: 'app-1', platform: 'greenhouse' });
  });

  it('never starts a second application at a company by itself, but does when the user asks', async () => {
    const app = baseApp({ job: { platform: 'greenhouse', title: 'Eng', companyId: 'mongo' } });
    const t = setup(app);
    t.prisma.application.count.mockResolvedValue(1);
    await expect(t.svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(t.queue.add).not.toHaveBeenCalled();
    expect((t.prisma.application.count.mock.calls as any[])[0][0].where).toMatchObject({ userId: 'u1', id: { not: 'app-1' }, job: { companyId: 'mongo' } });
    await t.svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(t.queue.add).toHaveBeenCalledTimes(1);
    const off = setup(app);
    off.prisma.application.count.mockResolvedValue(1);
    off.prisma.autopilotSettings.findUnique.mockResolvedValue({ companyCooldownDays: 0 });
    await off.svc.enqueueApply('app-1', 'u1');
    expect(off.queue.add).toHaveBeenCalledTimes(1);
  });

  it('scopes the lookup by user', async () => {
    const { svc, prisma } = setup(baseApp());
    await svc.enqueueApply('app-1', 'u1');
    expect(prisma.application.findFirst.mock.calls[0][0].where).toEqual({ id: 'app-1', userId: 'u1' });
  });

  it.each([['himalayas', 'Himalayas'], ['jobicy', 'Jobicy']])('refuses a %s job, whose terms want the user to apply there', async (platform, name) => {
    const { svc, queue, prisma } = setup(baseApp({ job: { platform, title: 'Eng' } }));
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toThrow(`This job came from ${name}`);
    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it('404s for an application the user does not own', async () => {
    const { svc, queue } = setup(null);
    await expect(svc.enqueueApply('app-1', 'someone-else')).rejects.toBeInstanceOf(NotFoundException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it.each(['submitted', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn'])('refuses status %s', async (status) => {
    const { svc, queue, prisma } = setup(baseApp({ status }));
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it.each(['failed', 'needs_input'])('refuses a %s row whose submit click was recorded, with a verify message', async (status) => {
    const { svc, queue, prisma } = setup(baseApp({ status, submitAttemptedAt: new Date() }));
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toThrow(/may already have gone through.*verify/is);
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a needs_input application (the inbox re-enqueue path)', async () => {
    const { svc, queue, prisma } = setup(baseApp({ status: 'needs_input' }));
    await svc.enqueueApply('app-1', 'u1', { userInitiated: false });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { status: 'needs_input' }, data: { status: 'queued' } });
    expect(queue.add.mock.calls[0][1]).not.toHaveProperty('userInitiated');
  });

  it('carries userInitiated into the job data only when set', async () => {
    const { svc, queue } = setup(baseApp());
    await svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(queue.add.mock.calls[0][1]).toEqual({ applicationId: 'app-1', userId: 'u1', platform: 'greenhouse', userInitiated: true });
  });

  it('a skipped application is never enqueued by the system, only by an explicit user action', async () => {
    const a = setup(baseApp({ status: 'skipped' }));
    await expect(a.svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    await expect(a.svc.enqueueApply('app-1', 'u1', { userInitiated: false })).rejects.toBeInstanceOf(ConflictException);
    expect(a.queue.add).not.toHaveBeenCalled();
    const b = setup(baseApp({ status: 'skipped' }));
    await b.svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(b.queue.add).toHaveBeenCalledTimes(1);
  });

  it('allows an explicit force past a recorded submit attempt and passes force to the job', async () => {
    const { svc, queue } = setup(baseApp({ status: 'needs_input', submitAttemptedAt: new Date() }));
    await svc.enqueueApply('app-1', 'u1', { force: true });
    expect(queue.add.mock.calls[0][1]).toEqual({ applicationId: 'app-1', userId: 'u1', platform: 'greenhouse', force: true });
  });

  it.each(['active', 'waiting', 'delayed'])('refuses when a %s job already exists', async (state) => {
    const job = { getState: vi.fn().mockResolvedValue(state), remove: vi.fn() };
    const { svc, queue } = setup(baseApp({ status: 'queued' }), job);
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
    expect(job.remove).not.toHaveBeenCalled();
  });

  it('refuses a freshly-claimed applying run even if the job record is gone', async () => {
    const { svc, queue } = setup(baseApp({ status: 'applying', updatedAt: new Date() }));
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('recovers a stale applying run (worker died long ago)', async () => {
    const stale = new Date(Date.now() - 3 * 3_600_000);
    const { svc, queue } = setup(baseApp({ status: 'applying', updatedAt: stale }));
    await svc.enqueueApply('app-1', 'u1');
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('removes a finished job record first so BullMQ does not dedupe the new job away', async () => {
    const job = { getState: vi.fn().mockResolvedValue('failed'), remove: vi.fn().mockResolvedValue(undefined) };
    const { svc, queue } = setup(baseApp({ status: 'failed' }), job);
    await svc.enqueueApply('app-1', 'u1');
    expect(job.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('increments retryCount only when asked', async () => {
    const a = setup(baseApp({ status: 'failed' }));
    await a.svc.enqueueApply('app-1', 'u1', { incrementRetry: true });
    expect(a.prisma.application.updateMany.mock.calls[0][0].data.retryCount).toEqual({ increment: 1 });

    const b = setup(baseApp({ status: 'failed' }));
    await b.svc.enqueueApply('app-1', 'u1');
    expect(b.prisma.application.updateMany.mock.calls[0][0].data.retryCount).toBeUndefined();
  });

  it('loses the optimistic claim race -> conflict, nothing enqueued', async () => {
    const { svc, prisma, queue } = setup(baseApp());
    prisma.application.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('reverts the status if the enqueue itself fails', async () => {
    const { svc, prisma, queue } = setup(baseApp({ status: 'failed' }));
    queue.add.mockRejectedValue(new Error('redis down'));
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toThrow('redis down');
    expect(prisma.application.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'app-1', status: 'queued' },
      data: { status: 'failed' },
    });
  });
});

describe('ApplicationsService.updateStatus', () => {
  it('"submitted" records when the user applied by hand', async () => {
    const { svc, prisma } = setup(baseApp({ status: 'needs_input' }));
    await svc.updateStatus('u1', 'app-1', 'submitted');
    expect(prisma.application.update.mock.calls[0][0].data).toMatchObject({ status: 'submitted', appliedAt: expect.any(Date) });
  });

  it.each(['queued', 'applying', 'failed', 'needs_input', 'matched', 'bogus'])('rejects %s', async (status) => {
    const { svc, prisma } = setup(baseApp());
    await expect(svc.updateStatus('u1', 'app-1', status)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.application.update).not.toHaveBeenCalled();
  });

  it.each(MANUAL_STATUSES)('allows %s and never touches stateMachineState', async (status) => {
    const { svc, prisma } = setup(baseApp({ status: 'submitted' }));
    await svc.updateStatus('u1', 'app-1', status);
    const data = prisma.application.update.mock.calls[0][0].data;
    expect(data.status).toBe(status);
    expect('stateMachineState' in data).toBe(false);
  });

  it.each(['queued', 'applying'])('refuses a manual change while the run is %s', async (current) => {
    const { svc, prisma } = setup(baseApp({ status: current }));
    await expect(svc.updateStatus('u1', 'app-1', 'rejected')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.application.update).not.toHaveBeenCalled();
  });

  it.each(['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected'])(
    'backfills a missing appliedAt when the current status is %s',
    async (current) => {
      const { svc, prisma } = setup(baseApp({ status: current }));
      await svc.updateStatus('u1', 'app-1', 'interviewing');
      expect(prisma.application.update.mock.calls[0][0].data.appliedAt).toBeInstanceOf(Date);
    },
  );

  it.each(['matched', 'failed', 'needs_input'])(
    'never backfills appliedAt for a never-submitted app (%s) marked withdrawn/rejected',
    async (current) => {
      for (const next of ['withdrawn', 'rejected']) {
        const { svc, prisma } = setup(baseApp({ status: current }));
        await svc.updateStatus('u1', 'app-1', next);
        expect('appliedAt' in prisma.application.update.mock.calls[0][0].data).toBe(false);
      }
    },
  );

  it('keeps an existing appliedAt', async () => {
    const { svc, prisma } = setup(baseApp({ status: 'submitted', appliedAt: new Date('2026-01-01') }));
    await svc.updateStatus('u1', 'app-1', 'offered');
    expect('appliedAt' in prisma.application.update.mock.calls[0][0].data).toBe(false);
  });
});

describe('ApplicationsService.getStats', () => {
  it('counts an applied-family status only when appliedAt is set', async () => {
    const { svc, prisma } = setup(baseApp());
    prisma.application.findMany = vi.fn().mockResolvedValue([
      { status: 'rejected', appliedAt: null },
      { status: 'rejected', appliedAt: new Date() },
      { status: 'submitted', appliedAt: new Date() },
    ]);
    prisma.application.count = vi.fn().mockResolvedValue(0);
    const stats = await svc.getStats('u1');
    expect(stats.applied).toBe(2);
    expect(prisma.application.count.mock.calls[0][0].where.appliedAt).toMatchObject({ not: null });
  });
});

describe('ApplicationsService.getStats: what waits and what counts as today', () => {
  it('keeps unconfirmed applications apart from the ones that need the user', async () => {
    const { svc, prisma } = setup(baseApp());
    const at = new Date();
    prisma.application.findMany = vi.fn().mockResolvedValue([
      { status: 'needs_input', submitAttemptedAt: null, lastError: 'question_unanswered' },
      { status: 'needs_input', submitAttemptedAt: at, lastError: 'submit_rejected' },
      { status: 'needs_input', submitAttemptedAt: at, lastError: 'requires_extension' },
    ]);
    expect(await svc.getStats('u1')).toMatchObject({ needsInput: 2, unconfirmed: 1 });
  });

  it('starts today at midnight where the user lives', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T19:00:00Z') }); // 00:30 on the 25th in India
    try {
      const { svc, prisma } = setup(baseApp());
      prisma.autopilotSettings.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' });
      await svc.getStats('u1');
      expect(prisma.application.count.mock.calls[0][0].where.appliedAt.gte.toISOString()).toBe('2026-12-24T18:30:00.000Z');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ApplicationsService.sweepStaleRuns', () => {
  const old = new Date(Date.now() - 5 * 3_600_000);

  it('fails abandoned rows, parks submit-attempted ones, skips live jobs, and is guarded by a lock', async () => {
    const { svc, prisma, queue, ephemeral } = setup(baseApp());
    prisma.application.findMany = vi.fn().mockResolvedValue([
      { id: 'dead', status: 'applying', updatedAt: old, submitAttemptedAt: null },
      { id: 'clicked', status: 'applying', updatedAt: old, submitAttemptedAt: old },
      { id: 'live', status: 'queued', updatedAt: old, submitAttemptedAt: null },
    ]);
    queue.getJob.mockImplementation(async (id: string) =>
      id === 'live' ? { getState: async () => 'waiting' } : null,
    );
    prisma.applicationTimeline.create = vi.fn().mockResolvedValue({});

    expect(await svc.sweepStaleRuns()).toBe(2);
    expect(ephemeral.acquireLock).toHaveBeenCalled();
    const calls = prisma.application.updateMany.mock.calls.map((c: any) => c[0]);
    expect(calls.map((c: any) => c.where.id)).toEqual(['dead', 'clicked']);
    expect(calls[0].data).toMatchObject({ status: 'failed', lastError: 'stale_run', stateMachineState: 'failed' });
    expect(calls[1].data).toMatchObject({ status: 'needs_input', lastError: 'submit_unconfirmed' });
  });

  it('does nothing when another instance holds the lock', async () => {
    const { svc, prisma, ephemeral } = setup(baseApp());
    ephemeral.acquireLock.mockResolvedValue(false);
    prisma.application.findMany = vi.fn();
    expect(await svc.sweepStaleRuns()).toBe(0);
    expect(prisma.application.findMany).not.toHaveBeenCalled();
  });
});

describe('enqueueApply: forcing past the double-submit marker (finding 2)', () => {
  const marked = (over: any = {}) => baseApp({ status: 'needs_input', submitAttemptedAt: new Date(), lastError: 'submit_rejected', ...over });

  it.each(['submit_rejected', 'submit_unconfirmed'])('a user-initiated "apply now" on a %s park is enqueued as an explicit force', async (lastError) => {
    const { svc, queue } = setup(marked({ lastError }));
    await svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(queue.add.mock.calls[0][1]).toMatchObject({ userInitiated: true, force: true });
  });

  it('a system-initiated run on the same row is still refused', async () => {
    const { svc, queue } = setup(marked());
    await expect(svc.enqueueApply('app-1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('a user-initiated run on any other marked row (e.g. failed with a marker) is still refused', async () => {
    const { svc } = setup(baseApp({ status: 'failed', submitAttemptedAt: new Date(), lastError: 'boom' }));
    await expect(svc.enqueueApply('app-1', 'u1', { userInitiated: true })).rejects.toBeInstanceOf(ConflictException);
    const parked = setup(marked({ lastError: 'captcha' }));
    await expect(parked.svc.enqueueApply('app-1', 'u1', { userInitiated: true })).rejects.toBeInstanceOf(ConflictException);
  });

  it('a user-initiated "apply now" on a skipped row claims it to queued and enqueues', async () => {
    const { svc, prisma, queue } = setup(baseApp({ status: 'skipped' }));
    await svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { status: 'skipped' }, data: { status: 'queued' } });
    expect(queue.add).toHaveBeenCalled();
  });
});

describe('ApplicationsService.setArchived', () => {
  const build = (rows: any[]) => {
    const t = setup(baseApp());
    t.prisma.application.findMany = vi.fn().mockResolvedValue(rows);
    return t;
  };

  it('archives, scopes by user, and never touches in-progress runs', async () => {
    const { svc, prisma, events } = build([
      { id: 'a', status: 'failed', lastError: 'timeout' },
      { id: 'b', status: 'applying', lastError: null },
    ]);
    const res = await svc.setArchived('u1', ['a', 'b', 'zzz'], true);
    expect(prisma.application.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', id: { in: ['a', 'b', 'zzz'] } });
    expect(prisma.application.update).toHaveBeenCalledTimes(1);
    expect(prisma.application.update.mock.calls[0][0].data.archivedAt).toBeInstanceOf(Date);
    expect(res.results.map((r: any) => r.success)).toEqual([true, false, false]);
    expect(events.sendToUser).toHaveBeenCalledWith('u1', 'applicationDeleted', { ids: ['a'] });
  });

  it('parks a removed matched row as skipped and restores it on undo', async () => {
    const t1 = build([{ id: 'a', status: 'matched', lastError: null }]);
    await t1.svc.setArchived('u1', ['a'], true);
    expect(t1.prisma.application.update.mock.calls[0][0].data).toMatchObject({ status: 'skipped', lastError: 'archived_by_user' });
    const t2 = build([{ id: 'a', status: 'skipped', lastError: 'archived_by_user' }]);
    await t2.svc.setArchived('u1', ['a'], false);
    expect(t2.prisma.application.update.mock.calls[0][0].data).toMatchObject({ archivedAt: null, status: 'matched', lastError: null });
  });

  it('a user-skipped row keeps its status on undo', async () => {
    const t = build([{ id: 'a', status: 'skipped', lastError: 'skipped_by_user' }]);
    await t.svc.setArchived('u1', ['a'], false);
    expect(t.prisma.application.update.mock.calls[0][0].data).toEqual({ archivedAt: null });
  });
});

describe('ApplicationsService retry / resume rules', () => {
  it('refuses to re-run a removed application', async () => {
    const { svc, queue } = setup(baseApp({ archivedAt: new Date() }));
    await expect(svc.enqueueApply('app-1', 'u1', { userInitiated: true })).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses a user retry of a failed run whose submit was attempted (no force)', async () => {
    const { svc, queue } = setup(baseApp({ status: 'failed', submitAttemptedAt: new Date() }));
    await expect(svc.enqueueApply('app-1', 'u1', { userInitiated: true })).rejects.toBeInstanceOf(ConflictException);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('allows a user retry of a failed run with no submit attempt', async () => {
    const { svc, queue } = setup(baseApp({ status: 'failed' }));
    await svc.enqueueApply('app-1', 'u1', { userInitiated: true });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});

describe('ApplicationsService.tailorApplication', () => {
  it('returns the repair note and links the resume', async () => {
    const t = setup(baseApp({ jobId: 'j1', job: { description: 'd', company: {} } }));
    const tailor: any = { tailorForJob: vi.fn().mockResolvedValue({ savedId: 'r2', repairNote: 'Removed an unsupported claim' }) };
    const svc = new ApplicationsService(t.prisma, t.events, tailor, t.queue, t.ephemeral, {} as any);
    t.prisma.application.update.mockResolvedValue({ id: 'app-1', job: { requirements: [] }, resume: { atsScore: 88 }, _count: { inboxItems: 0 } });
    const res = await svc.tailorApplication('u1', 'app-1');
    expect(res).toMatchObject({ tailored: true, resumeId: 'r2', atsScore: 88, repairNote: 'Removed an unsupported claim' });
    expect(res.note).toContain('Removed an unsupported claim');
    expect(t.prisma.applicationTimeline.create.mock.calls[0][0].data.details).toBe(res.note);
  });

  it('refuses once the application was sent', async () => {
    const t = setup(baseApp({ status: 'submitted', job: { description: 'd' } }));
    const svc = new ApplicationsService(t.prisma, t.events, {} as any, t.queue, t.ephemeral, {} as any);
    await expect(svc.tailorApplication('u1', 'app-1')).rejects.toBeInstanceOf(ConflictException);
  });
});
