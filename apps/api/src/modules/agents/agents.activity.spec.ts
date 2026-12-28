import { describe, expect, it, vi } from 'vitest';
import { AgentsController } from './agents.controller';

describe('AgentsController.activity', () => {
  it('aggregates per-platform counts and merges timeline, automation, and audit logs newest-first scoped to userId', async () => {
    const now = new Date();
    const older = new Date(now.getTime() - 60_000);
    const oldest = new Date(now.getTime() - 120_000);
    const prisma: any = {
      application: {
        findMany: vi.fn(async () => [
          { status: 'submitted', appliedAt: now, updatedAt: now, job: { platform: 'instahyre' } },
          { status: 'needs_input', appliedAt: null, updatedAt: now, job: { platform: 'instahyre' } },
          { status: 'submitted', appliedAt: now, updatedAt: now, job: { platform: 'linkedin' } },
        ]),
      },
      applicationTimeline: {
        findMany: vi.fn(async () => [
          {
            id: 't1',
            applicationId: 'a1',
            status: 'SUBMITTED',
            details: 'Submitted from your browser',
            automated: true,
            createdAt: now,
            application: { job: { title: 'AI Engineer', platform: 'instahyre', company: { name: 'Hexalog' } } },
          },
        ]),
      },
      automationLog: {
        findMany: vi.fn(async () => [
          { id: 'l1', agent: 'JobMatcher', action: 'scored_batch', status: 'ok', details: '12 jobs', duration: 350, createdAt: older },
        ]),
      },
      auditLog: {
        findMany: vi.fn(async () => [
          { id: 'u1', actor: 'user-1', action: 'site_apply.on', meta: { site: 'instahyre', token: 'secret-never-leak' }, createdAt: oldest },
        ]),
      },
    };
    const ctrl = new AgentsController({} as any, {} as any, {} as any, {} as any, {} as any, prisma);
    const res = await ctrl.activity('user-1', undefined, undefined, '20');

    expect(prisma.application.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1', archivedAt: null } }));
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1' } }));
    expect(res.platforms[0]).toMatchObject({ platform: 'instahyre', total: 2, submitted: 1, submitted24h: 1, needsInput: 1 });
    expect(res.platforms[1]).toMatchObject({ platform: 'linkedin', total: 1, submitted: 1, submitted24h: 1 });
    expect(res.activity.map((e) => e.id)).toEqual(['tl:t1', 'auto:l1', 'aud:u1']);
    expect(JSON.stringify(res)).not.toContain('secret-never-leak');
  });

  it('filters activity by platform and hides unrelated automation/audit items', async () => {
    const prisma: any = {
      application: { findMany: vi.fn(async () => []) },
      applicationTimeline: { findMany: vi.fn(async () => []) },
      automationLog: { findMany: vi.fn(async () => []) },
      auditLog: {
        findMany: vi.fn(async () => [
          { id: 'u1', actor: 'user-1', action: 'site_apply.on', meta: { site: 'instahyre' }, createdAt: new Date() },
          { id: 'u2', actor: 'user-1', action: 'linkedin.hold', meta: { reason: 'captcha' }, createdAt: new Date() },
        ]),
      },
    };
    const ctrl = new AgentsController({} as any, {} as any, {} as any, {} as any, {} as any, prisma);
    const res = await ctrl.activity('user-1', 'instahyre', undefined, '10');
    expect(prisma.automationLog.findMany).not.toHaveBeenCalled();
    expect(res.activity.map((e) => e.id)).toEqual(['aud:u1']);
  });
});
