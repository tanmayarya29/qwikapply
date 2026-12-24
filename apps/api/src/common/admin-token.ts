import type { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../modules/prisma/prisma.service';
import { signedInBefore } from '../modules/auth/strategies/jwt.strategy';

/**
 * Whether an `Authorization` header belongs to someone who is an admin right now. For pages served outside the Nest
 * guards. The role is read from the database, so removing someone's admin access works at once.
 */
export async function isAdminRequest(header: string | undefined, jwt: JwtService, prisma: PrismaService): Promise<boolean> {
  const token = header?.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return false;
  try {
    const { sub, iat } = await jwt.verifyAsync<{ sub: string; iat?: number }>(token);
    const user = await prisma.user.findUnique({ where: { id: sub }, select: { role: true, suspendedAt: true, passwordChangedAt: true } });
    return user?.role === 'admin' && !user.suspendedAt && !signedInBefore(iat, user.passwordChangedAt);
  } catch {
    return false;
  }
}
