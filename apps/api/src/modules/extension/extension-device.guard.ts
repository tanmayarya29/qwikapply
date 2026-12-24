import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { sha256 } from './device-token';

export const LAST_SEEN_THROTTLE_MS = 60_000;

/**
 * Authenticates extension requests: `Authorization: Device <token>`. Sets `req.user` (like the JWT
 * strategy) plus `req.extensionDevice`. Endpoints using it must also be @Public() so the global JWT guard skips them.
 */
@Injectable()
export class ExtensionDeviceGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const m = typeof header === 'string' ? header.match(/^Device\s+(\S+)$/i) : null;
    if (!m) throw new UnauthorizedException('Device token required');

    const device = await this.prisma.extensionDevice.findUnique({
      where: { tokenHash: sha256(m[1]) },
      include: { user: { select: { id: true, email: true, role: true, suspendedAt: true } } },
    });
    if (!device || device.revokedAt || !device.user) throw new UnauthorizedException('Invalid or revoked device token');

    if (device.user.suspendedAt) throw new ForbiddenException('This account has been suspended');

    const now = Date.now();
    if (!device.lastSeenAt || now - device.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS) {
      // Best effort; never fail the request over a heartbeat.
      this.prisma.extensionDevice
        .update({ where: { id: device.id }, data: { lastSeenAt: new Date(now) } })
        .catch(() => undefined);
    }

    req.user = { sub: device.userId, email: device.user.email, role: device.user.role };
    req.extensionDevice = { id: device.id, userId: device.userId };
    return true;
  }
}
