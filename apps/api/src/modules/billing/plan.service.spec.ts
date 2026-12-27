import { describe, expect, it } from 'vitest';
import { PlanService } from './plan.service';

function svc(sub: any, role = 'user') {
  const prisma = {
    subscription: { findUnique: async () => sub },
    user: { findUnique: async () => ({ role }) },
  };
  return new PlanService(prisma as any);
}

describe('PlanService', () => {
  it('free by default', async () => {
    expect(await svc(null).limits('u')).toEqual({ plan: 'free', maxDailyApplications: 5, maxFollows: 10, byok: false });
  });
  it('where nothing is sold the free limits are not a dead end', async () => {
    const prisma = { subscription: { findUnique: async () => null }, user: { findUnique: async () => ({ role: 'user' }) } };
    const at = (key?: string) => new PlanService(prisma as any, { get: () => key } as any).limits('u');
    expect(await at()).toMatchObject({ plan: 'free', maxDailyApplications: 1000, byok: true });
    expect(await at('sk_test')).toMatchObject({ plan: 'free', maxDailyApplications: 5, byok: false });
  });
  it('pro and team limits', async () => {
    expect(await svc({ plan: 'pro', status: 'active' }).limits('u')).toMatchObject({ plan: 'pro', maxDailyApplications: 50, maxFollows: 100, byok: true });
    expect(await svc({ plan: 'team', status: 'trialing' }).limits('u')).toMatchObject({ plan: 'team', maxDailyApplications: 200, maxFollows: 500, byok: true });
  });
  it('canceled subscriptions fall back to free; past_due keeps the plan', async () => {
    expect((await svc({ plan: 'pro', status: 'canceled' }).limits('u')).plan).toBe('free');
    expect((await svc({ plan: 'pro', status: 'past_due' }).limits('u')).plan).toBe('pro');
  });
  it('admins get BYOK and team limits', async () => {
    expect(await svc(null, 'admin').limits('u')).toMatchObject({ byok: true, maxDailyApplications: 1000, maxFollows: 10000 });
  });
  it('clamps the daily cap to the plan', async () => {
    expect(await svc(null).clampDailyCap('u', 40)).toBe(5);
    expect(await svc(null).clampDailyCap('u', 3)).toBe(3);
    expect(await svc({ plan: 'pro', status: 'active' }).clampDailyCap('u', 500)).toBe(50);
  });
});
