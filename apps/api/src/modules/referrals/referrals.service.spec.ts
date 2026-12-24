import { describe, expect, it, vi } from 'vitest';
import { randomCode, ReferralsService } from './referrals.service';

function setup(existingCode: string | null, updateImpl?: any) {
  const prisma = {
    user: {
      findUnique: vi.fn(async () => ({ referralCode: existingCode })),
      update: vi.fn(updateImpl ?? (async () => ({}))),
      count: vi.fn(async ({ where }: any) => (where.resumes ? 1 : 3)),
    },
  };
  const config = { get: vi.fn((_k: string, d: string) => d) };
  return { svc: new ReferralsService(prisma as any, config as any), prisma };
}

describe('ReferralsService', () => {
  it('randomCode is 8 unambiguous chars', () => {
    for (let i = 0; i < 50; i++) expect(randomCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  });
  it('returns existing code without writing', async () => {
    const { svc, prisma } = setup('ABCD2345');
    expect(await svc.get('u1')).toEqual({ code: 'ABCD2345', link: 'http://localhost:3000/register?ref=ABCD2345', invited: 3, joined: 1 });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
  it('lazily creates a code', async () => {
    const { svc, prisma } = setup(null);
    const r = await svc.get('u1');
    expect(r.code).toHaveLength(8);
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });
  it('retries on unique collision', async () => {
    let n = 0;
    const { svc, prisma } = setup(null, async () => { if (n++ < 2) throw { code: 'P2002' }; return {}; });
    await svc.get('u1');
    expect(prisma.user.update).toHaveBeenCalledTimes(3);
  });
});
