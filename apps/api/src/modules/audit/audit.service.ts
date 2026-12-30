import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Canonical action names. Keep them stable: they are queried and shown to users. */
export const AuditAction = {
  Register: 'auth.register',
  LoginSuccess: 'auth.login.success',
  LoginFailure: 'auth.login.failure',
  PasswordResetRequested: 'auth.password_reset_requested',
  PasswordReset: 'auth.password_reset',
  AiKeySet: 'ai_key.set',
  AiKeyDelete: 'ai_key.delete',
  AiModelsChanged: 'ai_models.changed',
  AccountExport: 'account.export',
  AccountDelete: 'account.delete',
  PlanChanged: 'billing.plan_changed',
  CheckoutStarted: 'billing.checkout_started',
  AdminRoutingChanged: 'admin.llm_routing_changed',
  AdminCompaniesChanged: 'admin.companies_changed',
  AdminJobSyncStarted: 'admin.job_sync_started',
  TermsAccepted: 'auth.terms_accepted',
  ExtensionConsent: 'extension.consent',
  EasyApplyOn: 'easy_apply.on',
  EasyApplyOff: 'easy_apply.off',
  EasyApplyHeld: 'easy_apply.held',
  SiteApplyOn: 'site_apply.on',
  SiteApplyOff: 'site_apply.off',
  SiteApplyHeld: 'site_apply.held',
  EasyApplyAutoOn: 'easy_apply.auto_on',
  EasyApplyAutoOff: 'easy_apply.auto_off',
  LinkedInReachOn: 'linkedin_reach.on',
  LinkedInReachOff: 'linkedin_reach.off',
  EasyApplySwitch: 'admin.easy_apply_switch',
  SiteAccountsConsent: 'site_accounts.consent',
  SiteAccountsUsed: 'site_accounts.used',
  SiteAccountsSwitch: 'admin.site_accounts_switch',
  SiteAccountsRealLogins: 'admin.site_accounts_real_logins',
  AutopilotControlsChanged: 'autopilot.controls_changed',
  UserSuspended: 'admin.user_suspended',
  UserUnsuspended: 'admin.user_unsuspended',
  UserRoleChanged: 'admin.user_role_changed',
  AutoEmailsOn: 'recruiter_emails.auto_on',
  AutoEmailsOff: 'recruiter_emails.auto_off',
  ConnectionsImported: 'linkedin_connections.imported',
  ConnectionsDeleted: 'linkedin_connections.deleted',
  RetentionRun: 'system.retention_run',
  GovDocumentAdded: 'gov_document.added',
  GovDocumentUsed: 'gov_document.used',
  GovDocumentDeleted: 'gov_document.deleted',
  PersonalAnswersSaved: 'personal_answers.saved',
  PersonalAnswersForgotten: 'personal_answers.forgotten',
  GovPersonalAllowed: 'gov_personal.allowed',
  GovPersonalForgotten: 'gov_personal.forgotten',
} as const;

export interface AuditEntry {
  /** Subject user, or null for system-wide actions. */
  userId?: string | null;
  /** user id, "system", or "admin:<id>". */
  actor: string;
  action: string;
  target?: string | null;
  meta?: Record<string, unknown>;
  ip?: string | null;
}

export interface AuditQuery {
  userId?: string;
  action?: string;
  limit?: number;
  before?: Date;
}

/** Meta keys that must never be persisted, even if a caller passes them by mistake. */
const FORBIDDEN_META = /pass(word)?|secret|token|api[-_]?key|^key$|encrypted|authorization|cookie/i;

function sanitizeValue(v: unknown, depth = 0): unknown {
  if (depth > 8 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((item) => sanitizeValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (FORBIDDEN_META.test(k)) continue;
    out[k] = sanitizeValue(val, depth + 1);
  }
  return out;
}

export function sanitizeMeta(meta: Record<string, unknown> | undefined): Prisma.InputJsonObject {
  return sanitizeValue(meta ?? {}) as Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Best-effort: an audit write failure must never break the audited action. */
  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          userId: entry.userId ?? null,
          actor: entry.actor,
          action: entry.action,
          target: entry.target ?? null,
          meta: sanitizeMeta(entry.meta),
          ip: entry.ip ?? null,
        },
      });
    } catch (err) {
      this.logger.error(`Failed to write audit log (${entry.action}): ${(err as Error).message}`);
    }
  }

  /** Admin list, with acting and target user ids resolved to emails for display. */
  async list(query: AuditQuery) {
    const rows = await this.listRaw(query);
    const idOf = (v: string | null | undefined) => (v ? v.replace(/^admin:/, '') : null);
    const ids = new Set<string>();
    for (const r of rows) for (const v of [idOf(r.actor), idOf(r.target)]) if (v && v !== 'system') ids.add(v);
    const users = ids.size
      ? await this.prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, email: true } })
      : [];
    const email = new Map(users.map((u) => [u.id, u.email]));
    return rows.map((r) => ({
      ...r,
      actorEmail: email.get(idOf(r.actor) ?? '') ?? null,
      targetEmail: email.get(idOf(r.target) ?? '') ?? null,
    }));
  }

  /** Plain rows (no email lookup): used for a user's own activity, so admin emails never reach users. */
  listRaw(query: AuditQuery) {
    const take = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    return this.prisma.auditLog.findMany({
      where: {
        ...(query.userId ? { userId: query.userId } : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.before ? { createdAt: { lt: query.before } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }
}

/** Best-effort client IP (works behind one proxy when `trust proxy` is set). */
export function clientIp(req: { ip?: string; headers?: Record<string, unknown> } | undefined): string | undefined {
  return req?.ip || undefined;
}
