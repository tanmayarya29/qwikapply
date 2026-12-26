import { Injectable } from '@nestjs/common';
import { AuditAction, AuditService } from '../audit/audit.service';
import { GmailService } from '../gmail/gmail.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SiteAccountsSettingDto, SiteAccountsStatusDto, SiteCheckResultDto, SiteCodeResultDto, SiteEventDto } from './site-accounts.dto';
import { CREATE_HOSTS, siteRule } from './site-rules';

export const SITE_ACCOUNTS_SWITCH = 'site_accounts';
const CODE_AGE_MS = 15 * 60_000;
const hostKey = (host: string) => `${SITE_ACCOUNTS_SWITCH}:${host}`;

/**
 * Says whether the extension may sign in to a job site or create an account there: the user's own consent, the list of
 * sites, and the stops. It never receives a password or a username; those stay encrypted in the browser.
 */
@Injectable()
export class SiteAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gmail: GmailService,
  ) {}

  private async stopped(host?: string): Promise<boolean> {
    const keys = [SITE_ACCOUNTS_SWITCH, ...(host ? [hostKey(host)] : [])];
    return (await this.prisma.featureSwitch.count({ where: { key: { in: keys }, enabled: false } })) > 0;
  }

  async status(userId: string): Promise<SiteAccountsStatusDto> {
    const [s, stopped] = await Promise.all([this.prisma.siteAccountSettings.findUnique({ where: { userId } }), this.stopped()]);
    return { available: !stopped, signIn: !!s?.signInAt, create: !!s?.createAt, realSites: !!s?.realLoginsAt, anySite: !!s?.anySiteAt, createHosts: Object.keys(CREATE_HOSTS) };
  }

  async set(userId: string, dto: SiteAccountsSettingDto): Promise<SiteAccountsStatusDto> {
    const at = (on?: boolean) => (on === undefined ? undefined : on ? new Date() : null);
    const data = { signInAt: at(dto.signIn), createAt: at(dto.create) };
    await this.prisma.siteAccountSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await this.audit.record({ userId, actor: userId, action: AuditAction.SiteAccountsConsent, meta: { signIn: dto.signIn, create: dto.create } });
    return this.status(userId);
  }

  /** Asked before every step, so switching something off counts from the next one. */
  async check(userId: string, url: string): Promise<SiteCheckResultDto> {
    const rule = siteRule(url);
    const [s, stopped, user, profile] = await Promise.all([
      this.prisma.siteAccountSettings.findUnique({ where: { userId } }),
      this.stopped(rule?.host),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
      this.prisma.applicationProfile.findUnique({ where: { userId }, select: { email: true } }),
    ]);
    const mayStore = !!rule && (rule.test || !!s?.realLoginsAt);
    // The user's own choice for their own accounts: sign in anywhere, and new accounts wherever the terms do not rule us out.
    const any = !!rule && !!s?.anySiteAt;
    const why = (consent: Date | null | undefined, off: string, site: boolean, banned: string) => {
      const reason = !mayStore
        ? 'Signing in to real sites opens once QwikApply’s login vault has passed a security test.'
        : stopped
          ? 'QwikApply has stopped this for now.'
          : !consent
            ? off
            : !site
              ? banned
              : '';
      return { allowed: !reason, reason };
    };
    return {
      mayStore,
      email: profile?.email?.trim() || user.email,
      signIn: why(s?.signInAt, 'Signing in for you is off. Turn it on in QwikApply.', any || !!rule?.signIn, 'This site does not allow tools like QwikApply to sign in.'),
      create: why(s?.createAt, 'Creating accounts for you is off. Turn it on in QwikApply.', (any && !rule.banned) || !!rule?.create, rule?.banned ? 'This site does not allow tools like QwikApply to create accounts.' : 'QwikApply has not cleared this site’s terms for creating accounts.'),
    };
  }

  /** A code this site has just emailed, for the page that is waiting for it. Same consent as signing in. */
  async code(userId: string, url: string, since: number): Promise<SiteCodeResultDto> {
    const { signIn, create } = await this.check(userId, url);
    if (!signIn.allowed && !create.allowed) return { mailbox: false, code: null };
    const from = Math.min(Date.now(), Math.max(since, Date.now() - CODE_AGE_MS));
    return this.gmail.findSiteCode(userId, new URL(url).hostname, new Date(from));
  }

  /** The user's own activity log: which site and what happened, nothing else. */
  async log(userId: string, dto: SiteEventDto) {
    const rule = siteRule(dto.url);
    if (rule) await this.audit.record({ userId, actor: userId, action: AuditAction.SiteAccountsUsed, target: rule.host, meta: { event: dto.event } });
    return { ok: true };
  }

  async getSwitch() {
    const off = await this.prisma.featureSwitch.findMany({ where: { key: { startsWith: SITE_ACCOUNTS_SWITCH }, enabled: false }, select: { key: true } });
    const keys = off.map((r) => r.key);
    return { enabled: !keys.includes(SITE_ACCOUNTS_SWITCH), stoppedHosts: keys.filter((k) => k.startsWith(hostKey(''))).map((k) => k.slice(hostKey('').length)) };
  }

  async setSwitch(adminId: string, enabled: boolean, host?: string) {
    const key = host ? hostKey(host) : SITE_ACCOUNTS_SWITCH;
    await this.prisma.featureSwitch.upsert({ where: { key }, create: { key, enabled, updatedBy: adminId }, update: { enabled, updatedBy: adminId } });
    await this.audit.record({ userId: null, actor: `admin:${adminId}`, action: AuditAction.SiteAccountsSwitch, meta: { enabled, host: host ?? 'all' } });
    return this.getSwitch();
  }
}
