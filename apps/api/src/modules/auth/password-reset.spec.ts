import { describe, expect, it, vi } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { signedInBefore } from './strategies/jwt.strategy';

function setup(over: Record<string, unknown> = {}, count = 0) {
  const user: any = { id: 'u1', email: 'a@example.com', password: 'old-hash', suspendedAt: null, passwordChangedAt: null, ...over };
  const prisma: any = {
    user: {
      findFirst: vi.fn(async ({ where }: any) => (where.email.equals.toLowerCase() === user.email ? user : null)),
      findUnique: vi.fn(async ({ where }: any) => (where.id === user.id || where.email === user.email ? user : null)),
      updateMany: vi.fn(async ({ where, data }: any) => { if (where.password !== user.password) return { count: 0 }; Object.assign(user, data); return { count: 1 }; }),
    },
    auditLog: { count: vi.fn(async () => count) },
  };
  const email: any = { isEnabled: () => true, send: vi.fn(async () => {}) };
  const audit: any = { record: vi.fn(async () => {}) };
  const config: any = { getOrThrow: () => 'server-secret', get: (_: string, d: string) => d };
  const jwt = new JwtService({ secret: 'server-secret', signOptions: { expiresIn: '7d' } });
  return { user, prisma, email, jwt, audit, svc: new PasswordResetService(prisma, jwt, audit, config, email) };
}
const tokenIn = (email: any) => email.send.mock.calls[0][1].link.split('#')[1];

describe('password reset', () => {
  it('sends a link that sets a new password once and ends older sessions', async () => {
    const t = setup();
    expect(await t.svc.sendLink('A@Example.com')).toBe(true);
    const token = tokenIn(t.email);
    await t.svc.reset(token, 'a-new-password');
    expect(await bcrypt.compare('a-new-password', t.user.password)).toBe(true);
    expect(signedInBefore(Math.floor(Date.now() / 1000) - 60, t.user.passwordChangedAt)).toBe(true);
    await expect(t.svc.reset(token, 'another-one')).rejects.toThrow(/already used/);
  });

  it('refuses a session token, a changed token and an expired one', async () => {
    const t = setup();
    const secret = 'server-secret:password-reset:u1:old-hash';
    for (const bad of [t.jwt.sign({ sub: 'u1' }), 'nonsense', t.jwt.sign({ sub: 'u2' }, { secret }), t.jwt.sign({ sub: 'u1' }, { secret, expiresIn: -10 })]) {
      await expect(t.svc.reset(bad, 'a-new-password')).rejects.toThrow(/expired or was already used/);
    }
    expect(t.user.password).toBe('old-hash');
  });

  it('a reset link is not a sign-in', async () => {
    const t = setup();
    await t.svc.sendLink('a@example.com');
    expect(() => t.jwt.verify(tokenIn(t.email))).toThrow();
  });

  it('answers the same for unknown addresses and limits how many links are sent', async () => {
    const t = setup();
    expect(t.svc.request('nobody@example.com')).toEqual(t.svc.request('a@example.com'));
    expect(await t.svc.sendLink('nobody@example.com')).toBe(false);
    const busy = setup({}, 3);
    expect(await busy.svc.sendLink('a@example.com')).toBe(false);
    expect(busy.email.send).not.toHaveBeenCalled();
    expect(await setup({ suspendedAt: new Date() }).svc.sendLink('a@example.com')).toBe(false);
  });
});

describe('sign-in limit', () => {
  it('stops after ten wrong passwords, even with the right one', async () => {
    const t = setup({ password: await bcrypt.hash('right-password', 4), role: 'user', name: 'A' }, 10);
    const auth = new AuthService(t.prisma, t.jwt, t.audit);
    await expect(auth.login('a@example.com', 'right-password')).rejects.toMatchObject({ status: 429 });
    t.prisma.auditLog.count.mockResolvedValue(9);
    await expect(auth.login('a@example.com', 'right-password')).resolves.toHaveProperty('accessToken');
  });
});
