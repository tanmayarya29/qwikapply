import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuditAction, AuditService } from '../audit/audit.service';
import { EmailChannel } from '../notifications/channels/email.channel';
import { PrismaService } from '../prisma/prisma.service';

const LINK_MINUTES = 30;
const LINKS_PER_HOUR = 3;
const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly email: EmailChannel,
  ) {}

  /** The current password is part of the signing key, so a link stops working once the password has changed. */
  private secret(user: { id: string; password: string | null }): string {
    return `${this.config.getOrThrow<string>('JWT_SECRET')}:password-reset:${user.id}:${user.password ?? ''}`;
  }

  /** Says the same whether or not the account exists. */
  request(email: string, ip?: string): { emailAvailable: boolean } {
    const emailAvailable = this.email.isEnabled();
    // Not awaited: the time an answer takes must not show whether the account exists either.
    if (emailAvailable) void this.sendLink(email, ip).catch((err) => this.logger.error(`Password reset email failed: ${(err as Error).message}`));
    return { emailAvailable };
  }

  async sendLink(email: string, ip?: string): Promise<boolean> {
    const user = await this.prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } }, select: { id: true, email: true, password: true, suspendedAt: true } });
    if (!user || user.suspendedAt) return false;
    const recent = await this.prisma.auditLog.count({ where: { userId: user.id, action: AuditAction.PasswordResetRequested, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (recent >= LINKS_PER_HOUR) return false;
    await this.audit.record({ userId: user.id, actor: 'anonymous', action: AuditAction.PasswordResetRequested, ip });

    const token = this.jwt.sign({ sub: user.id }, { secret: this.secret(user), expiresIn: `${LINK_MINUTES}m` });
    const web = this.config.get<string>('WEB_URL', 'http://localhost:3000').replace(/\/$/, '');
    await this.email.send({ id: user.id, email: user.email, telegramChatId: null }, {
      kind: 'info',
      title: 'Choose a new password',
      body: `Someone asked to reset the password of your QwikApply account. If it was you, open the link within ${LINK_MINUTES} minutes. If not, ignore this email: your password stays the same.`,
      // After the #, so the token never reaches server logs or other sites.
      link: `${web}/reset-password#${token}`,
    });
    return true;
  }

  async reset(token: string, password: string, ip?: string) {
    const claims = this.jwt.decode<{ sub?: unknown } | null>(token);
    const id = typeof claims?.sub === 'string' ? claims.sub : null;
    const user = id ? await this.prisma.user.findUnique({ where: { id }, select: { id: true, password: true, suspendedAt: true } }) : null;
    if (!user || user.suspendedAt) throw new BadRequestException(BAD_LINK);
    try {
      this.jwt.verify(token, { secret: this.secret(user) });
    } catch {
      throw new BadRequestException(BAD_LINK);
    }
    const hash = await bcrypt.hash(password, 12);
    // Only if the password is still the one the link was made for: two uses at once cannot both win.
    const done = await this.prisma.user.updateMany({ where: { id: user.id, password: user.password }, data: { password: hash, passwordChangedAt: new Date() } });
    if (!done.count) throw new BadRequestException(BAD_LINK);
    await this.audit.record({ userId: user.id, actor: user.id, action: AuditAction.PasswordReset, ip });
    return { ok: true };
  }
}
