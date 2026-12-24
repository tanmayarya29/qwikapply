import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

/** Whether a session (its `iat`, in whole seconds) is older than the user's latest password change. */
export const signedInBefore = (iat: number | undefined, changedAt: Date | null): boolean =>
  !!changedAt && (iat ?? 0) < Math.floor(changedAt.getTime() / 1000);

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /** Loads the user (one primary-key select, no extra query) so deleted/suspended accounts and role changes take effect immediately. */
  async validate(payload: { sub: string; email: string; role?: string; iat?: number }) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, suspendedAt: true, passwordChangedAt: true },
    });
    if (!user || signedInBefore(payload.iat, user.passwordChangedAt)) throw new UnauthorizedException();
    if (user.suspendedAt) throw new ForbiddenException('This account has been suspended');
    return { sub: user.id, email: user.email, role: user.role };
  }
}
