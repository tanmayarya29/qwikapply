import { describe, it, expect, vi } from 'vitest';
import { ScraperService } from './scraper.service';

const settings = (over: any = {}) => ({
  userId: 'u1', mode: 'full_auto', paused: false, dailyCap: 2, perPlatformDailyCap: {}, timezone: 'UTC', ...over,
});
const app = (id: string, userId = 'u1', platform = 'greenhouse') => ({
  id, userId, status: 'failed', retryCount: 0, nextRetryAt: null, submitAttemptedAt: null, lastError: 'site_error_page',
  job: { platform, companyId: `c-${id}` },
});

function build(rows: any[], st: any, applied: any[] = []) {
  const prisma: any = {
    application: {
      findMany: vi.fn(async (a: any) => (a.include ? rows : applied)),
      count: vi.fn(async () => 0),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    autopilotSettings: { findUnique: vi.fn(async ({ where }: any) => (typeof st === 'function' ? st(where.userId) : st)) },
  };
  const applications: any = { enqueueApply: vi.fn(async () => ({})) };
  const ephemeral: any = { acquireLock: vi.fn(async () => true) };
  const svc = new ScraperService(prisma, {} as any, {} as any, {} as any, ephemeral, applications, {} as any);
  return { svc, applications, prisma };
}

describe('retry cron obeys autopilot (finding 5c)', () => {
  it('skips users whose autopilot is paused', async () => {
    const t = build([app('a'), app('b')], settings({ paused: true }));
    await t.svc.retryFailedApplications();
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
  });

  it('counts retries against the daily cap (in-flight/applied today + retries enqueued this run)', async () => {
    const t = build([app('a'), app('b'), app('c')], settings({ dailyCap: 2 }), [{ job: { platform: 'greenhouse' } }]);
    await t.svc.retryFailedApplications();
    // one already counted today, cap 2 -> only the first retry fits
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['a']);
  });

  it('puts a form back in the matches when its company was applied to lately, instead of failing for weeks', async () => {
    const t = build([app('a'), app('b')], settings({ dailyCap: 10, companyCooldownDays: 30 }));
    t.prisma.application.count.mockImplementation(async ({ where }: any) => (where.job.companyId === 'c-a' ? 1 : 0));
    await t.svc.retryFailedApplications();
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['b']);
    expect(t.prisma.application.updateMany).toHaveBeenCalledTimes(1);
    expect(t.prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'a', status: 'failed' }, data: { status: 'matched' } });
  });

  it('enforces the per-platform cap', async () => {
    const t = build([app('a', 'u1', 'lever'), app('b', 'u1', 'greenhouse')], settings({ dailyCap: 10, perPlatformDailyCap: { lever: 0 } }));
    await t.svc.retryFailedApplications();
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['b']);
  });

  it('users without autopilot settings are not capped, and a rate_limited retry does not consume a retry', async () => {
    const limited = { ...app('a'), lastError: 'rate_limited' };
    const t = build([limited, app('b')], null);
    await t.svc.retryFailedApplications();
    expect(t.applications.enqueueApply.mock.calls).toEqual([
      ['a', 'u1', { incrementRetry: false }],
      ['b', 'u1', { incrementRetry: true }],
    ]);
  });
});
