import { describe, expect, it, vi } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { isAdminRequest } from './admin-token';

const jwt = new JwtService({ secret: 'test' });
const header = `Bearer ${jwt.sign({ sub: 'u1', role: 'admin' })}`;
const db = (user: object | null) => ({ user: { findUnique: vi.fn().mockResolvedValue(user) } }) as any;
const admin = { role: 'admin', suspendedAt: null, passwordChangedAt: null };

describe('isAdminRequest', () => {
  it('lets a current admin in', async () => expect(await isAdminRequest(header, jwt, db(admin))).toBe(true));

  it.each([
    ['whose admin access was removed after signing in', { ...admin, role: 'user' }],
    ['who is suspended', { ...admin, suspendedAt: new Date() }],
    ['who changed their password since', { ...admin, passwordChangedAt: new Date(Date.now() + 60_000) }],
    ['whose account is gone', null],
  ])('refuses someone %s', async (_n, user) => expect(await isAdminRequest(header, jwt, db(user))).toBe(false));

  it('refuses a missing or invalid token', async () => {
    expect(await isAdminRequest(undefined, jwt, db(admin))).toBe(false);
    expect(await isAdminRequest('Bearer nonsense', jwt, db(admin))).toBe(false);
  });
});
