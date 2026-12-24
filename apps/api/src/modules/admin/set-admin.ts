import type { PrismaClient } from '@prisma/client';
import { AuditAction } from '../audit/audit.service';

export interface SetAdminResult {
  email: string;
  name: string;
  createdAt: Date;
  changed: boolean;
}

/**
 * Gives or removes the admin role from the terminal, which is how the first admin is made. The account must already
 * exist: nothing here (or in sign-up) turns an address into an admin later, because sign-up does not prove who owns it.
 */
export async function setAdmin(
  prisma: Pick<PrismaClient, 'user' | 'auditLog' | '$transaction'>,
  email: string,
  admin: boolean,
): Promise<SetAdminResult> {
  const users = await prisma.user.findMany({
    where: { email: { equals: email.trim(), mode: 'insensitive' } },
    select: { id: true, email: true, name: true, role: true, createdAt: true, suspendedAt: true },
  });
  if (users.length === 0) throw new Error('No account with that email. Sign up in the app first, then run this again.');
  if (users.length > 1) throw new Error('More than one account matches that email. Nothing changed.');
  const [user] = users;
  if (admin && user.suspendedAt) throw new Error('That account is suspended. Nothing changed.');

  const role = admin ? 'admin' : 'user';
  const result = { email: user.email, name: user.name, createdAt: user.createdAt };
  if (user.role === role) return { ...result, changed: false };
  if (!admin && (await prisma.user.count({ where: { role: 'admin' } })) <= 1) {
    throw new Error('That is the only admin. Make someone else an admin first. Nothing changed.');
  }

  // Both or neither: a role change is never left out of the audit log.
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { role } }),
    prisma.auditLog.create({
      data: { userId: user.id, actor: 'system', action: AuditAction.UserRoleChanged, target: user.id, meta: { from: user.role, to: role, via: 'terminal' } },
    }),
  ]);
  return { ...result, changed: true };
}
