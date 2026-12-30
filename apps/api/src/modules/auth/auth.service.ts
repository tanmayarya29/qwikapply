import { Injectable, UnauthorizedException, ConflictException, ForbiddenException, BadRequestException, HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { currentTermsVersion } from './terms';

export const SUSPENDED_MESSAGE = 'This account has been suspended. Contact support if you think this is a mistake.';

const MAX_WRONG_PASSWORDS = 10;
const WRONG_PASSWORD_WINDOW_MS = 15 * 60_000;

/** During a private test, SIGNUP_EMAILS (comma-separated) names the only addresses that may create an account. Empty: anyone may. */
export function mayRegister(email: string, allowed = process.env.SIGNUP_EMAILS): boolean {
  if (!allowed?.trim()) return true;
  return allowed.toLowerCase().split(',').some((a) => a.trim() === email.trim().toLowerCase());
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async register(
    data: { email: string; name: string; password: string; referralCode?: string; acceptTerms: boolean },
    ip?: string,
  ) {
    if (data.acceptTerms !== true) {
      throw new BadRequestException('You must accept the Terms of Service to create an account');
    }
    const email = data.email.trim().toLowerCase();
    if (!mayRegister(email)) {
      throw new ForbiddenException('QwikApply is in a private test. Sign-up isn’t open yet.');
    }
    const existing = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (existing) {
      throw new ConflictException('User with this email already exists');
    }

    const referredById = await this.resolveReferrer(data.referralCode, email);
    const hashedPassword = await bcrypt.hash(data.password, 12);
    const termsVersion = currentTermsVersion();
    const user = await this.prisma.user.create({
      data: {
        email,
        name: data.name,
        password: hashedPassword,
        termsAcceptedAt: new Date(),
        termsVersion,
        ...(referredById ? { referredById } : {}),
      },
    });

    await this.audit.record({ userId: user.id, actor: user.id, action: AuditAction.Register, ip });
    await this.audit.record({
      userId: user.id,
      actor: user.id,
      action: AuditAction.TermsAccepted,
      ip,
      meta: { termsVersion, via: 'register' },
    });
    return this.generateTokenResponse(user);
  }

  /** Invalid/unknown codes (and self-referral) are ignored silently; never fails registration. */
  private async resolveReferrer(code: string | undefined, email: string): Promise<string | null> {
    if (!code || !/^[A-Za-z0-9]{1,16}$/.test(code)) return null;
    try {
      const referrer = await this.prisma.user.findUnique({
        where: { referralCode: code.toUpperCase() },
        select: { id: true, email: true },
      });
      if (!referrer || referrer.email.toLowerCase() === email.toLowerCase()) return null;
      return referrer.id;
    } catch {
      return null;
    }
  }

  async login(email: string, password: string, ip?: string) {
    const user = await this.prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });
    if (!user || !user.password) {
      await this.audit.record({
        userId: user?.id ?? null,
        actor: user?.id ?? 'anonymous',
        action: AuditAction.LoginFailure,
        ip,
        meta: { reason: user ? 'no_password' : 'unknown_email', email: email.toLowerCase() },
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (await this.tooManyWrongPasswords(user)) {
      throw new HttpException('Too many wrong passwords. Wait 15 minutes, or choose a new password with “Forgot your password?”.', 429);
    }

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      await this.audit.record({
        userId: user.id,
        actor: user.id,
        action: AuditAction.LoginFailure,
        ip,
        meta: { reason: 'bad_password' },
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.suspendedAt) {
      await this.audit.record({
        userId: user.id,
        actor: user.id,
        action: AuditAction.LoginFailure,
        ip,
        meta: { reason: 'suspended' },
      });
      throw new ForbiddenException(SUSPENDED_MESSAGE);
    }

    await this.audit.record({ userId: user.id, actor: user.id, action: AuditAction.LoginSuccess, ip });
    return this.generateTokenResponse(user);
  }

  /** Counted from the audit log. A new password starts the count again. */
  private async tooManyWrongPasswords(user: { id: string; passwordChangedAt: Date | null }): Promise<boolean> {
    const since = Math.max(Date.now() - WRONG_PASSWORD_WINDOW_MS, user.passwordChangedAt?.getTime() ?? 0);
    const wrong = await this.prisma.auditLog.count({ where: { userId: user.id, action: AuditAction.LoginFailure, createdAt: { gte: new Date(since) } } });
    return wrong >= MAX_WRONG_PASSWORDS;
  }

  async validateGoogleUser(profile: { email: string; name: string; avatarUrl?: string }) {
    const email = profile.email.trim().toLowerCase();
    let user = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });

    if (!user) {
      if (!mayRegister(email)) {
        throw new ForbiddenException('QwikApply is in a private test. Sign-up isn’t open yet.');
      }
      user = await this.prisma.user.create({
        data: {
          email,
          name: profile.name,
          avatarUrl: profile.avatarUrl,
        },
      });
    }

    if (user.suspendedAt) throw new ForbiddenException(SUSPENDED_MESSAGE);
    await this.audit.record({ userId: user.id, actor: user.id, action: AuditAction.LoginSuccess, meta: { via: 'google' } });
    return this.generateTokenResponse(user);
  }

  async validateToken(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        role: true,
        termsVersion: true,
        termsAcceptedAt: true,
      },
    });
    if (!user) return user;
    return { ...user, needsTermsAcceptance: user.termsVersion !== currentTermsVersion() };
  }

  /** Records acceptance of the current terms version for an existing user (e.g. after a version bump). */
  async acceptTerms(userId: string, ip?: string) {
    const termsVersion = currentTermsVersion();
    const termsAcceptedAt = new Date();
    await this.prisma.user.update({ where: { id: userId }, data: { termsAcceptedAt, termsVersion } });
    await this.audit.record({
      userId,
      actor: userId,
      action: AuditAction.TermsAccepted,
      ip,
      meta: { termsVersion, via: 'accept-terms' },
    });
    return { termsVersion, termsAcceptedAt, needsTermsAcceptance: false };
  }

  private generateTokenResponse(user: { id: string; email: string; name: string; role: string }) {
    const payload = { sub: user.id, email: user.email, role: user.role };
    return {
      accessToken: this.jwt.sign(payload),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    };
  }
}
