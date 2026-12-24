import { describe, expect, it, vi } from 'vitest';
import { setAdmin } from './set-admin';

const account = { id: 'u1', email: 'person@example.com', name: 'Test Person', role: 'user', createdAt: new Date(0), suspendedAt: null as Date | null };

function db(users: (typeof account)[], admins = 1) {
  return {
    user: { findMany: vi.fn().mockResolvedValue(users), count: vi.fn().mockResolvedValue(admins), update: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn().mockResolvedValue([]),
  };
}

describe('setAdmin', () => {
  it('makes an existing account an admin and logs it in the same transaction', async () => {
    const prisma = db([account]);
    expect((await setAdmin(prisma as any, ' Person@Example.com ', true)).changed).toBe(true);
    expect(prisma.user.findMany.mock.calls[0][0].where.email).toEqual({ equals: 'Person@Example.com', mode: 'insensitive' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { role: 'admin' } });
    expect(prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({
      userId: 'u1', actor: 'system', action: 'admin.user_role_changed', meta: { from: 'user', to: 'admin' },
    });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
  });

  it('changes nothing when the account already has the role', async () => {
    const prisma = db([{ ...account, role: 'admin' }]);
    expect((await setAdmin(prisma as any, account.email, true)).changed).toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['no account', [], true, 1, 'No account'],
    ['two accounts that differ only in case', [account, { ...account, id: 'u2' }], true, 1, 'More than one'],
    ['a suspended account', [{ ...account, suspendedAt: new Date() }], true, 1, 'suspended'],
    ['removing the only admin', [{ ...account, role: 'admin' }], false, 1, 'only admin'],
  ] as const)('refuses for %s', async (_name, users, admin, admins, message) => {
    const prisma = db([...users], admins);
    await expect(setAdmin(prisma as any, account.email, admin)).rejects.toThrow(message);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('removes admin when another admin remains', async () => {
    const prisma = db([{ ...account, role: 'admin' }], 2);
    await setAdmin(prisma as any, account.email, false);
    expect(prisma.user.update.mock.calls[0][0].data).toEqual({ role: 'user' });
  });
});
