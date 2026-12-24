import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { estimateCostUsd } from './llm-pricing';

function build(user: any = { id: 'u2', role: 'user', suspendedAt: null }) {
  const prisma: any = {
    user: {
      count: vi.fn(async () => 10),
      findUnique: vi.fn(async () => user),
      findMany: vi.fn(async () => [
        {
          id: 'u1', email: 'a@x.test', name: 'A', role: 'user', createdAt: new Date(), suspendedAt: new Date(),
          subscription: { plan: 'pro', status: 'active' }, _count: { applications: 3 },
        },
        {
          id: 'u2', email: 'b@x.test', name: 'B', role: 'admin', createdAt: new Date(), suspendedAt: null,
          subscription: { plan: 'pro', status: 'canceled' }, _count: { applications: 0 },
        },
      ]),
      update: vi.fn(async () => ({})),
    },
    subscription: { groupBy: vi.fn(async () => [{ plan: 'pro', _count: { _all: 2 } }, { plan: 'team', _count: { _all: 1 } }]) },
    llmUsage: {
      count: vi.fn(async () => 2),
      groupBy: vi.fn(async () => [
        { provider: 'gemini', model: 'gemini-3.5-flash', _count: { _all: 4 }, _sum: { inputTokens: 1_000_000, outputTokens: 100_000 } },
        { provider: 'x', model: 'mystery', _count: { _all: 1 }, _sum: { inputTokens: 5, outputTokens: null } },
      ]),
    },
    $queryRaw: vi.fn(),
  };
  const today = new Date().toISOString().slice(0, 10);
  prisma.$queryRaw
    .mockResolvedValueOnce([{ n: 4 }])
    .mockResolvedValueOnce([{ d: today, n: 5 }])
    .mockResolvedValueOnce([{ d: today, status: 'failed', n: 1 }, { d: today, status: 'needs_input', n: 2 }]);
  const audit: any = { record: vi.fn(async () => {}) };
  const queue: any = { getJobCounts: vi.fn(async () => ({ waiting: 1, active: 2, delayed: 3, failed: 4 })) };
  const events: any = { disconnectUser: vi.fn() };
  return { svc: new AdminService(prisma, audit, queue, events), prisma, audit, events };
}

describe('llm pricing', () => {
  it('prices known models per million tokens and flags unknown ones', () => {
    expect(estimateCostUsd('gemini-3.5-flash', 1_000_000, 100_000)).toEqual({ costUsd: 0.55, priced: true });
    expect(estimateCostUsd('anthropic.claude-sonnet-5-5', 1_000_000, 0).priced).toBe(true);
    expect(estimateCostUsd('mystery', 1000, 1000)).toEqual({ costUsd: 0, priced: false });
  });
});

describe('AdminService.overview', () => {
  it('returns the documented shape', async () => {
    const { svc } = build();
    const o = await svc.overview();
    expect(o.users).toEqual({ total: 10, activeLast7d: 4, byPlan: { free: 7, pro: 2, team: 1 } });
    expect(o.applications.today).toBe(5);
    expect(o.applications.last7d).toHaveLength(7);
    expect(o.applications.last7d[6]).toMatchObject({ submitted: 5, failed: 1, needsInput: 2 });
    expect(o.queues).toEqual([{ name: 'apply', waiting: 1, active: 2, delayed: 3, failed: 4 }]);
    expect(o.llm.last24h).toMatchObject({ calls: 5, errors: 2, inputTokens: 1_000_005, outputTokens: 100_000, estCostUsd: 0.55 });
    expect(o.llm.byModel[0]).toMatchObject({ model: 'gemini-3.5-flash', priced: true, estCostUsd: 0.55 });
    expect(o.llm.byModel[1]).toMatchObject({ model: 'mystery', priced: false, estCostUsd: 0 });
  });
});

describe('AdminService users', () => {
  it('lists users with plan (only entitled subscriptions count) and suspended flag', async () => {
    const { svc, prisma } = build();
    const res = await svc.listUsers({ search: 'x', page: 2, pageSize: 500 });
    expect(res.total).toBe(10);
    expect(res.items[0]).toMatchObject({ plan: 'pro', suspended: true, applicationsCount: 3 });
    expect(res.items[1]).toMatchObject({ plan: 'free', suspended: false });
    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({ skip: 100, take: 100 });
  });

  it('refuses self-demotion and self-suspension', async () => {
    const { svc } = build();
    await expect(svc.updateUser('a1', 'a1', { role: 'user' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateUser('a1', 'a1', { suspended: true })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s for an unknown user, 400s for an empty patch', async () => {
    const { svc } = build(null);
    await expect(svc.updateUser('a1', 'zz', { role: 'admin' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.updateUser('a1', 'zz', {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('changes role and suspension and audits each change', async () => {
    const { svc, prisma, audit, events } = build();
    await svc.updateUser('a1', 'u2', { role: 'admin', suspended: true }, '9.9.9.9');
    expect(events.disconnectUser).toHaveBeenCalledWith('u2');
    const data = prisma.user.update.mock.calls[0][0].data;
    expect(data.role).toBe('admin');
    expect(data.suspendedAt).toBeInstanceOf(Date);
    const actions = audit.record.mock.calls.map((c: any) => c[0].action);
    expect(actions).toEqual(['admin.user_role_changed', 'admin.user_suspended']);
    expect(audit.record.mock.calls[0][0]).toMatchObject({ actor: 'admin:a1', userId: 'u2', ip: '9.9.9.9' });
  });

  it('unsuspends by clearing suspendedAt', async () => {
    const { svc, prisma, audit } = build({ id: 'u2', role: 'user', suspendedAt: new Date() });
    await svc.updateUser('a1', 'u2', { suspended: false });
    expect(prisma.user.update.mock.calls[0][0].data.suspendedAt).toBeNull();
    expect(audit.record.mock.calls[0][0].action).toBe('admin.user_unsuspended');
  });
});
