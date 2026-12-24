import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DelayedError } from 'bullmq';
import { AutomationProcessor } from './automation.processor';

function makeJob(applicationId: string, userId: string, over: any = {}) {
  return {
    id: applicationId,
    data: { applicationId, userId, platform: 'greenhouse', ...over },
    moveToDelayed: vi.fn(async () => undefined),
  } as any;
}

describe('AutomationProcessor per-user parallelism', () => {
  let settingsByUser: Record<string, any>;
  let foreign: number;
  let release: Array<() => void>;
  let orchestrator: any;
  let prisma: any;
  let proc: AutomationProcessor;

  beforeEach(() => {
    settingsByUser = {};
    foreign = 0;
    release = [];
    orchestrator = { applyToJob: vi.fn(() => new Promise((res) => release.push(() => res({ status: 'submitted' })))) };
    prisma = {
      jobPreference: { findUnique: vi.fn(async (): Promise<any> => null) },
      autopilotSettings: { findUnique: vi.fn(async ({ where }: any) => settingsByUser[where.userId] ?? null) },
      application: { count: vi.fn(async () => foreign), updateMany: vi.fn(async () => ({ count: 1 })) },
    };
    proc = new AutomationProcessor(orchestrator, prisma);
    process.env.APPLY_CONCURRENCY = '4';
  });

  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('does not run a queued job abroad without a visa once the user wants only sponsored ones, unless they pressed Apply', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ abroadIfSponsored: true });
    prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    prisma.application.count.mockResolvedValue(0); // the country is known, and the job is not one they allow
    expect(await proc.process(makeJob('a1', 'u1'), 't')).toEqual({ status: 'skipped', reason: 'no_visa_sponsorship' });
    expect(prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'a1', status: 'queued' }, data: { status: 'matched' } });
    expect(orchestrator.applyToJob).not.toHaveBeenCalled();
    void proc.process(makeJob('a2', 'u1', { userInitiated: true }), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(1);
  });

  it('puts a job back when its country is unknown, even after the user answered its questions, unless they pressed Apply', async () => {
    prisma.jobPreference.findUnique.mockResolvedValue({ abroadIfSponsored: true });
    prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    prisma.application.count.mockImplementation(async (a: any) => (a.where.job?.countries?.isEmpty ? 1 : 0));
    expect(await proc.process(makeJob('a1', 'u1'), 't')).toEqual({ status: 'skipped', reason: 'country_unknown' });
    expect(prisma.application.updateMany.mock.calls[0][0]).toEqual({ where: { id: 'a1', userId: 'u1', status: 'queued' }, data: { status: 'matched' } });
    expect(orchestrator.applyToJob).not.toHaveBeenCalled();
    void proc.process(makeJob('a2', 'u1', { userInitiated: true }), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(1);
  });

  it('runs up to serverParallel at once and delays the next job without a retry attempt or a status change', async () => {
    settingsByUser.u1 = { serverParallel: 2 };
    const j1 = makeJob('a1', 'u1'), j2 = makeJob('a2', 'u1'), j3 = makeJob('a3', 'u1');
    const p1 = proc.process(j1, 't1');
    const p2 = proc.process(j2, 't2');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    await expect(proc.process(j3, 't3')).rejects.toBeInstanceOf(DelayedError);
    expect(j3.moveToDelayed).toHaveBeenCalledTimes(1);
    expect(j3.moveToDelayed.mock.calls[0][1]).toBe('t3');
    expect(j3.moveToDelayed.mock.calls[0][0]).toBeGreaterThan(Date.now());
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    expect(prisma.application.updateMany).not.toHaveBeenCalled(); // status untouched
    release.forEach((r) => r());
    await Promise.all([p1, p2]);
    // a slot is free again
    const j4 = makeJob('a3', 'u1');
    const p4 = proc.process(j4, 't4');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(3);
    release[2]();
    await p4;
  });

  it('does not block other users', async () => {
    settingsByUser.u1 = { serverParallel: 1 };
    settingsByUser.u2 = { serverParallel: 1 };
    const p1 = proc.process(makeJob('a1', 'u1'), 't');
    await settle();
    await expect(proc.process(makeJob('a2', 'u1'), 't')).rejects.toBeInstanceOf(DelayedError);
    const p3 = proc.process(makeJob('b1', 'u2'), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    release.forEach((r) => r());
    await Promise.all([p1, p3]);
  });

  it('counts runs of the same user on other worker processes (status applying)', async () => {
    settingsByUser.u1 = { serverParallel: 1 };
    foreign = 1;
    const j = makeJob('a1', 'u1');
    await expect(proc.process(j, 't')).rejects.toBeInstanceOf(DelayedError);
    expect(orchestrator.applyToJob).not.toHaveBeenCalled();
    foreign = 0;
    const p = proc.process(makeJob('a1', 'u1'), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(1);
    release[0]();
    await p;
  });

  it('a user with no row gets the default of 2, and never more than the global concurrency', async () => {
    process.env.APPLY_CONCURRENCY = '1';
    settingsByUser.u1 = { serverParallel: 5 };
    const p1 = proc.process(makeJob('a1', 'u1'), 't');
    await settle();
    await expect(proc.process(makeJob('a2', 'u1'), 't')).rejects.toBeInstanceOf(DelayedError);
    release[0]();
    await p1;
    process.env.APPLY_CONCURRENCY = '4';
    const q = [proc.process(makeJob('c1', 'nobody'), 't'), proc.process(makeJob('c2', 'nobody'), 't')];
    await settle();
    await expect(proc.process(makeJob('c3', 'nobody'), 't')).rejects.toBeInstanceOf(DelayedError);
    release.forEach((r) => r());
    await Promise.all(q);
  });

  it('settings changes apply immediately (read per job)', async () => {
    settingsByUser.u1 = { serverParallel: 1 };
    const p1 = proc.process(makeJob('a1', 'u1'), 't');
    await settle();
    settingsByUser.u1 = { serverParallel: 3 };
    const p2 = proc.process(makeJob('a2', 'u1'), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    release.forEach((r) => r());
    await Promise.all([p1, p2]);
  });

  it('releases the slot when the run throws', async () => {
    settingsByUser.u1 = { serverParallel: 1 };
    orchestrator.applyToJob.mockRejectedValueOnce(new Error('boom'));
    await expect(proc.process(makeJob('a1', 'u1'), 't')).rejects.toThrow('boom');
    const p = proc.process(makeJob('a2', 'u1'), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    release[0]();
    await p;
  });

  it('serverApplyEnabled=false: automatic ATS jobs do not run (queued goes back to matched); manual and login-walled do', async () => {
    settingsByUser.u1 = { serverApplyEnabled: false };
    const auto = await proc.process(makeJob('a1', 'u1'), 't');
    expect(auto).toMatchObject({ status: 'skipped', reason: 'server_apply_disabled' });
    expect(orchestrator.applyToJob).not.toHaveBeenCalled();
    expect(prisma.application.updateMany).toHaveBeenCalledWith({ where: { id: 'a1', userId: 'u1', status: 'queued' }, data: { status: 'matched' } });

    const manual = proc.process(makeJob('a2', 'u1', { userInitiated: true }), 't');
    const li = proc.process(makeJob('a3', 'u1', { platform: 'linkedin' }), 't');
    await settle();
    expect(orchestrator.applyToJob).toHaveBeenCalledTimes(2);
    release.forEach((r) => r());
    await Promise.all([manual, li]);
  });
});
