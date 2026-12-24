import { describe, it, expect, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { InboxResumeService } from './inbox-resume.service';

function build(opts: { paused?: boolean; status?: string } = {}) {
  let listener: any;
  const inbox: any = { onResolved: vi.fn((cb: any) => { listener = cb; return () => { listener = null; }; }) };
  const applications: any = { enqueueApply: vi.fn(async () => ({})) };
  const prisma: any = {
    application: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      updateMany: vi.fn(async () => ({ count: 1 })),
      findFirst: vi.fn(async () => ({ status: opts.status ?? 'needs_input' })),
    },
    applicationTimeline: { create: vi.fn(async () => ({})), count: vi.fn(async () => 0) },
    jobPreference: { findUnique: vi.fn(async (): Promise<any> => null) },
    autopilotSettings: { findUnique: vi.fn(async () => (opts.paused === undefined ? null : { paused: opts.paused })) },
  };
  const svc = new InboxResumeService(inbox, applications, prisma);
  svc.onModuleInit();
  return { svc, inbox, applications, prisma, emit: (e: any) => listener(e) };
}

describe('InboxResumeService', () => {
  it('subscribes on init and unsubscribes on destroy', () => {
    const t = build();
    expect(t.inbox.onResolved).toHaveBeenCalledTimes(1);
    t.svc.onModuleDestroy();
    expect(() => t.emit({})).toThrow();
  });

  it('re-enqueues (system-initiated) after a resolved question item', async () => {
    const t = build();
    await t.emit({ userId: 'u1', applicationIds: ['a1', 'a2'], kind: 'question' });
    expect(t.applications.enqueueApply.mock.calls).toEqual([
      ['a1', 'u1', { userInitiated: false }],
      ['a2', 'u1', { userInitiated: false }],
    ]);
  });

  it('leaves an answered application parked while its job’s country is unknown and the user wants sponsored jobs only', async () => {
    const t = build();
    t.prisma.jobPreference.findUnique.mockResolvedValue({ abroadIfSponsored: true });
    t.prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    t.prisma.application.count = vi.fn(async (a: any) => (a.where.id === 'unknown' && a.where.job.countries.isEmpty ? 1 : 0));
    await t.emit({ userId: 'u1', applicationIds: ['unknown', 'known'], kind: 'question' });
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['known']);
  });

  it('holds a second application at one company after an answer, unless the user chose to apply anyway', async () => {
    const t = build({ paused: false });
    const job = { companyId: 'c1', title: 'Backend Engineer', location: 'Pune', countries: ['india'], company: { name: 'Example Corp' } };
    t.prisma.autopilotSettings.findUnique.mockResolvedValue({ paused: false, companyCooldownDays: 30 });
    t.prisma.application.findMany.mockImplementation(async (a: any) =>
      a.where.id ? [{ id: a.where.id.in[0], job }] : [{ id: 'sent', status: 'submitted', appliedAt: new Date(), job: { ...job, title: 'Data Engineer' } }],
    );
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'question' });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
    t.prisma.applicationTimeline.count.mockResolvedValue(1);
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'question' });
    expect(t.applications.enqueueApply).toHaveBeenCalledWith('a1', 'u1', { userInitiated: false, anyway: true });
  });

  it.each(['login', 'captcha'])('a resolved %s item does not re-enqueue (the user re-runs via "apply now")', async (kind) => {
    const t = build();
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
  });

  it('an approved approval on a parked (needs_input) row re-enqueues', async () => {
    const t = build({ status: 'needs_input' });
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'approval', approved: true });
    expect(t.applications.enqueueApply).toHaveBeenCalledWith('a1', 'u1', { userInitiated: false });
    expect(t.prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it('an approved approval on a row still matched is NOT enqueued (the scheduler applies it under caps/hours)', async () => {
    const t = build({ status: 'matched' });
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'approval', approved: true });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
  });

  it('while autopilot is paused neither answers nor approvals re-enqueue', async () => {
    const t = build({ paused: true, status: 'needs_input' });
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'question' });
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'approval', approved: true });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
  });

  it('a rejected approval marks the application skipped coherently (status + state) and never enqueues, even when paused', async () => {
    const t = build({ paused: true });
    await t.emit({ userId: 'u1', applicationIds: ['a1'], kind: 'approval', approved: false });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
    expect(t.prisma.application.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', userId: 'u1', status: { in: ['needs_input', 'matched'] } },
      data: { status: 'skipped', stateMachineState: 'skipped', lastError: 'rejected_by_user', nextRetryAt: null },
    });
  });

  it('a Conflict for one application does not stop the others', async () => {
    const t = build();
    t.applications.enqueueApply.mockRejectedValueOnce(new ConflictException('in progress'));
    await t.emit({ userId: 'u1', applicationIds: ['a1', 'a2'], kind: 'question' });
    expect(t.applications.enqueueApply).toHaveBeenCalledTimes(2);
  });
});
