import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService, mayRegister } from './auth.service';

function setup(user: any | null) {
  const prisma = {
    user: {
      findUnique: vi.fn(async () => user),
      findFirst: vi.fn(async () => user),
      create: vi.fn(async ({ data }: any) => ({ id: 'new-user', role: 'user', ...data })),
    },
  };
  Object.assign(prisma, { auditLog: { count: vi.fn(async () => 0) } });
  const jwt = { sign: vi.fn(() => 'jwt') };
  const audit = { record: vi.fn(async () => {}) };
  return { svc: new AuthService(prisma as any, jwt as any, audit as any), audit, prisma };
}

describe('AuthService audit hooks', () => {
  it('records a successful login with the ip', async () => {
    const user = { id: 'u1', email: 'a@b.c', name: 'A', role: 'user', password: await bcrypt.hash('correct-horse', 4) };
    const { svc, audit } = setup(user);
    await svc.login('a@b.c', 'correct-horse', '2.2.2.2');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'auth.login.success', ip: '2.2.2.2' }));
  });

  it('records a failed login for a wrong password and for an unknown email, never the password', async () => {
    const user = { id: 'u1', email: 'a@b.c', name: 'A', role: 'user', password: await bcrypt.hash('correct-horse', 4) };
    const wrong = setup(user);
    await expect(wrong.svc.login('a@b.c', 'wrong-pass', '3.3.3.3')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(wrong.audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'auth.login.failure', meta: { reason: 'bad_password' } }));

    const unknown = setup(null);
    await expect(unknown.svc.login('Ghost@x.y', 'wrong-pass')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(unknown.audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: null, action: 'auth.login.failure' }));
    expect(JSON.stringify([wrong.audit.record.mock.calls, unknown.audit.record.mock.calls])).not.toContain('wrong-pass');
  });

  it('records registration', async () => {
    const { svc, audit, prisma } = setup(null);
    prisma.user.findUnique.mockResolvedValue(null);
    await svc.register({ email: 'n@e.w', name: 'New', password: 'password123', acceptTerms: true }, '4.4.4.4');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'new-user', action: 'auth.register', ip: '4.4.4.4' }));
  });
});

describe('AuthService referral on register', () => {
  const reg = (referrer: any | null) => {
    const s = setup(null);
    s.prisma.user.findUnique.mockImplementation((async ({ where }: any) => (where.referralCode ? referrer : null)) as any);
    return s;
  };
  const input = { email: 'n@e.w', name: 'New', password: 'password123', acceptTerms: true };

  it('sets referredById for a valid code (case-insensitive)', async () => {
    const s = reg({ id: 'ref1', email: 'ref@x.y' });
    await s.svc.register({ ...input, referralCode: 'abcd2345' });
    expect(s.prisma.user.create.mock.calls[0][0].data.referredById).toBe('ref1');
  });
  it('silently ignores an unknown code', async () => {
    const s = reg(null);
    await s.svc.register({ ...input, referralCode: 'ZZZZZZZZ' });
    expect(s.prisma.user.create.mock.calls[0][0].data.referredById).toBeUndefined();
  });
  it('ignores self-referral', async () => {
    const s = reg({ id: 'me', email: 'N@E.W' });
    await s.svc.register({ ...input, referralCode: 'ABCD2345' });
    expect(s.prisma.user.create.mock.calls[0][0].data.referredById).toBeUndefined();
  });
});

describe('AuthService compliance', () => {
  const base = { email: 'n@e.w', name: 'New', password: 'password123' };

  it('rejects registration without accepted terms', async () => {
    const s = setup(null);
    await expect(s.svc.register({ ...base, acceptTerms: false })).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.svc.register({ ...base } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(s.prisma.user.create).not.toHaveBeenCalled();
  });

  it('stores terms acceptance with the current version and audits it', async () => {
    const s = setup(null);
    await s.svc.register({ ...base, acceptTerms: true });
    const data = s.prisma.user.create.mock.calls[0][0].data;
    expect(data.termsAcceptedAt).toBeInstanceOf(Date);
    expect(data.termsVersion).toBe(process.env.TERMS_VERSION || '2026-11');
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'auth.terms_accepted' }));
  });

  it('blocks login for a suspended user with 403 and audits it', async () => {
    const user = { id: 'u1', email: 'a@b.c', name: 'A', role: 'user', suspendedAt: new Date(), password: await bcrypt.hash('correct-horse', 4) };
    const s = setup(user);
    await expect(s.svc.login('a@b.c', 'correct-horse')).rejects.toBeInstanceOf(ForbiddenException);
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ meta: { reason: 'suspended' } }));
  });

  it('me flags needsTermsAcceptance when the version differs', async () => {
    const stale = setup({ id: 'u1', role: 'user', termsVersion: '2020-01', termsAcceptedAt: new Date() });
    expect(await stale.svc.validateToken('u1')).toMatchObject({ needsTermsAcceptance: true, role: 'user' });
    const current = setup({ id: 'u1', role: 'user', termsVersion: process.env.TERMS_VERSION || '2026-11', termsAcceptedAt: new Date() });
    expect(await current.svc.validateToken('u1')).toMatchObject({ needsTermsAcceptance: false });
  });

  it('acceptTerms updates the user and audits', async () => {
    const s = setup(null) as any;
    s.prisma.user.update = vi.fn(async () => ({}));
    const res = await s.svc.acceptTerms('u1', '1.1.1.1');
    expect(s.prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1' }, data: expect.objectContaining({ termsVersion: res.termsVersion }) }),
    );
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'auth.terms_accepted', ip: '1.1.1.1' }));
  });
});

describe('mayRegister', () => {
  it('lets anyone in when no list is set, and only the listed addresses when one is', () => {
    expect(mayRegister('a@b.c', '')).toBe(true);
    expect(mayRegister('A@b.c', 'x@y.z, a@B.c')).toBe(true);
    expect(mayRegister('other@b.c', 'x@y.z, a@b.c')).toBe(false);
    expect(mayRegister('other@b.c', ',')).toBe(false);
  });

  it('stops registration before anything is saved', async () => {
    vi.stubEnv('SIGNUP_EMAILS', 'a@b.c');
    const s = setup(null);
    await expect(s.svc.register({ email: 'other@b.c', name: 'O', password: 'password123', acceptTerms: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(s.prisma.user.create).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
