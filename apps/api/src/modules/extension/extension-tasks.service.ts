import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import * as fs from 'fs';
import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { AppState } from '../agents/core/state-machine';
import {
  RunOutcome,
  SUBMITTED_FAMILY_STATUSES,
  buildTerminalUpdate,
  finalizeOutcome,
  outcomeToState,
  terminalWriteWhere,
} from '../automation/run-outcome';
import { loadPolicyCounters } from '../automation/autopilot-counters';
import { ParkingService } from '../automation/parking.service';
import { pickResumeFile, resumeFileName } from '../automation/ats-runner.service';
import { AutopilotService } from '../autopilot/autopilot.service';
import { StorageService } from '../storage/storage.service';
import type { InboxQuestion } from '../inbox/inbox.types';
import type { PolicySettings } from '../autopilot/autopilot-policy';
import { AutoSubmitDecision, AutoSubmitSettings, decideAutoSubmit, minGapSeconds, withPlatformDefaults } from './auto-submit';
import { NotificationsService } from '../notifications/notifications.service';
import { MatchingService } from '../matching/matching.service';
import { PrismaService } from '../prisma/prisma.service';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { oneTimeLookup, resolveAnswer } from '../profile/answer-resolver';
import type { ResolverField, ResolverProfile } from '../profile/answer-resolver';
import { AnswerFieldDto } from './dto/extension.dto';
import { LOGIN_WALLED_PLATFORMS, detectPlatform } from './device-token';

export interface TaskResultResponse {
  ok: boolean;
  status: string;
  alreadySubmitted?: boolean;
  ignored?: boolean;
  reason?: string;
}

export const REQUIRES_EXTENSION = 'requires_extension';
/** Statuses an extension "submitted" report may move to submitted. */
export const SUBMITTABLE_STATUSES: string[] = [AppStatus.NEEDS_INPUT, AppStatus.MATCHED, AppStatus.QUEUED];

@Injectable()
export class ExtensionTasksService {
  private readonly logger = new Logger(ExtensionTasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly autopilot?: AutopilotService,
    @Optional() private readonly parking?: ParkingService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly matching?: MatchingService,
  ) {}

  /** Has this browser opted in to hands-off auto-apply? Unknown device = no. */
  private async autoApplyConsented(userId: string, deviceId?: string): Promise<boolean> {
    if (!deviceId) return false;
    const d = await this.prisma.extensionDevice.findFirst({
      where: { id: deviceId, userId, revokedAt: null },
      select: { autoApplyConsentedAt: true },
    });
    return !!d?.autoApplyConsentedAt;
  }

  async listTasks(userId: string, deviceId?: string) {
    const autoApplyConsented = await this.autoApplyConsented(userId, deviceId);
    const rows = await this.prisma.application.findMany({
      // A recorded submit attempt is never offered again: it may already have gone through.
      where: { userId, status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION, submitAttemptedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        matchScore: true,
        matchSource: true,
        job: {
          select: {
            title: true,
            url: true,
            platform: true,
            description: true,
            companyId: true,
            company: { select: { name: true } },
          },
        },
        inboxItems: { where: { kind: 'approval' }, select: { status: true, response: true } },
      },
    });
    const now = new Date();
    const settings = this.autopilot ? ((await this.autopilot.get(userId)) as unknown as AutoSubmitSettings) : null;
    const counters = settings
      ? await loadPolicyCounters(this.prisma, userId, settings.timezone, now)
      : { appliedToday: 0, appliedTodayByPlatform: {} };
    const lastApplied = settings ? await this.lastAppliedByCompany(userId, [...new Set(rows.map((r) => r.job.companyId))]) : {};

    const tasks = rows.map((a) => {
      const autoSubmit = decideAutoSubmit({
        settings,
        candidate: {
          matchScore: a.matchScore ?? 0,
          matchSource: a.matchSource,
          companyName: a.job.company?.name ?? '',
          companyId: a.job.companyId,
          title: a.job.title,
          description: a.job.description ?? '',
          platform: a.job.platform,
          lastAppliedToCompanyAt: lastApplied[a.job.companyId] ?? null,
        },
        counters,
        approved: a.inboxItems.some((i) => i.status === 'answered' && (i.response as any)?.approved === true),
        now,
        autoApplyConsented,
      });
      return {
        applicationId: a.id,
        jobTitle: a.job.title,
        company: a.job.company?.name ?? '',
        url: a.job.url,
        platform: a.job.platform,
        autoSubmit: { allowed: autoSubmit.allowed, code: autoSubmit.code, reason: autoSubmit.reason },
      };
    });

    const prefs = await this.prisma.jobPreference?.findUnique({ where: { userId }, select: { maxYearsRequired: true, graduationYears: true } }).catch(() => null);
    const withDefaults = settings ? withPlatformDefaults(settings) : null;
    const platformCaps = (withDefaults?.perPlatformDailyCap ?? {}) as Record<string, unknown>;
    return {
      tasks,
      auto: {
        appliedToday: counters.appliedTodayByPlatform.linkedin ?? 0,
        appliedTodayTotal: counters.appliedToday,
        dailyCap: settings?.dailyCap ?? 0,
        linkedinCap: typeof platformCaps.linkedin === 'number' ? platformCaps.linkedin : null,
        paused: settings?.paused ?? false,
        dryRun: settings?.dryRun ?? false,
        autoApplyConsented,
        minGapSeconds: minGapSeconds(process.env, settings?.linkedinMinGapSeconds),
        linkedinApplyEnabled: settings?.linkedinApplyEnabled !== false,
        extensionTabs: settings?.extensionTabs === 2 ? 2 : 1,
        /** The browser reads the job page and skips jobs outside these limits (see checkEligibility). */
        eligibility: { maxYearsRequired: prefs?.maxYearsRequired ?? null, graduationYears: prefs?.graduationYears ?? [] },
      },
    };
  }

  private async lastAppliedByCompany(userId: string, companyIds: string[]): Promise<Record<string, Date>> {
    if (!companyIds.length) return {};
    const rows = await this.prisma.application.findMany({
      where: { userId, appliedAt: { not: null }, job: { companyId: { in: companyIds } } },
      select: { appliedAt: true, job: { select: { companyId: true } } },
    });
    const out: Record<string, Date> = {};
    for (const r of rows) {
      const at = r.appliedAt as Date;
      if (!out[r.job.companyId] || at > out[r.job.companyId]) out[r.job.companyId] = at;
    }
    return out;
  }

  /** Re-evaluates the auto-submit policy for one application right now (used just before the Submit click). */
  private async decideNow(userId: string, app: any, now: Date, autoApplyConsented: boolean): Promise<AutoSubmitDecision> {
    const settings = this.autopilot ? ((await this.autopilot.get(userId)) as unknown as AutoSubmitSettings) : null;
    if (!settings) return decideAutoSubmit({ settings, candidate: {} as any, counters: { appliedToday: 0, appliedTodayByPlatform: {} }, approved: false, now, autoApplyConsented });
    const counters = await loadPolicyCounters(this.prisma, userId, (settings as PolicySettings).timezone, now);
    const lastApplied = await this.lastAppliedByCompany(userId, [app.job.companyId]);
    return decideAutoSubmit({
      settings,
      candidate: {
        matchScore: app.matchScore ?? 0,
        matchSource: app.matchSource,
        companyName: app.job.company?.name ?? '',
        companyId: app.job.companyId,
        title: app.job.title,
        description: app.job.description ?? '',
        platform: app.job.platform,
        lastAppliedToCompanyAt: lastApplied[app.job.companyId] ?? null,
      },
      counters,
      approved: (app.inboxItems ?? []).some((i: any) => i.status === 'answered' && i.response?.approved === true),
      now,
      autoApplyConsented,
    });
  }

  /**
   * Called by the extension immediately BEFORE it clicks the final Submit. Re-checks the policy, then sets
   * submitAttemptedAt atomically; a second call (or a call after a crash) is refused, so a task can never be
   * submitted twice. Once set, the application is no longer offered as a task.
   */
  async markSubmitAttempt(userId: string, applicationId: string, deviceId?: string) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: {
        id: true,
        status: true,
        lastError: true,
        matchScore: true,
        matchSource: true,
        submitAttemptedAt: true,
        job: { select: { title: true, url: true, platform: true, description: true, companyId: true, company: { select: { name: true } } } },
        inboxItems: { where: { kind: 'approval' }, select: { status: true, response: true } },
      },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (app.submitAttemptedAt) {
      throw new ConflictException('A submit was already attempted for this application. Verify on the job site before retrying.');
    }
    if (app.status !== AppStatus.NEEDS_INPUT || app.lastError !== REQUIRES_EXTENSION) {
      throw new ConflictException(`Application is not waiting for your browser (status "${app.status}")`);
    }
    const decision = await this.decideNow(userId, app, new Date(), await this.autoApplyConsented(userId, deviceId));
    if (!decision.allowed) throw new ForbiddenException(decision.reason);

    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION, submitAttemptedAt: null },
      data: { submitAttemptedAt: new Date() },
    });
    if (res.count === 0) throw new ConflictException('A submit was already attempted for this application.');
    await this.timeline(applicationId, 'NOTE', 'Submitting from your browser (automatic)');
    return { ok: true };
  }

  /** The resume file the extension should attach for this application (tailored PDF first, else the original). */
  async getResumeFile(userId: string, applicationId: string): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    if (!this.storage) throw new NotFoundException('File storage is not available');
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT },
      select: { resumeId: true },
    });
    if (!app) throw new NotFoundException('Application not found');
    const [applicationResume, masters, profile] = await Promise.all([
      app.resumeId ? this.prisma.resume.findFirst({ where: { id: app.resumeId, userId } }) : Promise.resolve(null),
      this.prisma.resume.findMany({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, take: 5 }),
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
    ]);
    const picked = pickResumeFile(applicationResume, masters);
    if (!picked.fileKey) throw new NotFoundException('No resume file is available');
    const ext = (picked.fileKey.match(/\.(pdf|docx?|rtf|txt)$/i)?.[0] ?? '.pdf').toLowerCase();
    const fileName = resumeFileName(profile, ext);
    const tmp = await this.storage.downloadToTempFile(picked.fileKey, fileName);
    try {
      const buffer = await fs.promises.readFile(tmp.path);
      const contentType =
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : ext === '.doc'
              ? 'application/msword'
              : 'application/octet-stream';
      return { buffer, fileName, contentType };
    } finally {
      await tmp.cleanup();
    }
  }

  async answers(userId: string, url: string, fields: AnswerFieldDto[]) {
    const [profile, qa, app] = await Promise.all([
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
      this.prisma.qAEntry.findMany({ where: { userId }, select: { question: true, answer: true } }),
      this.prisma.application.findFirst({
        where: { userId, job: { url } },
        select: { oneTimeAnswers: true, job: { select: { company: { select: { name: true } } } } },
      }),
    ]);
    const rp: ResolverProfile = (profile ?? {}) as ResolverProfile;
    const ctx = { companyName: app?.job?.company?.name ?? null };

    const answers = fields.map((f) => {
      const field: ResolverField = {
        key: f.key,
        label: f.label,
        fieldType: f.fieldType,
        required: f.required,
        ...(f.options?.length ? { options: f.options } : {}),
      };
      const once = oneTimeLookup(app?.oneTimeAnswers, f.key, f.label);
      if (once) return { key: f.key, value: once, source: 'user' };
      const r = resolveAnswer(field, rp, qa, ctx);
      return { key: f.key, value: r.answer ?? null, source: r.answer ? r.source : null };
    });

    return {
      answers,
      profile: {
        firstName: profile?.firstName ?? null,
        lastName: profile?.lastName ?? null,
        email: profile?.email ?? null,
        phone: profile?.phone ?? null,
      },
    };
  }

  async reportResult(
    userId: string,
    applicationId: string,
    outcome: 'submitted' | 'abandoned' | 'needs_input' | 'failed' | 'external' | 'skipped',
    pageUrl?: string,
    extra: { reason?: string; questions?: InboxQuestion[]; externalUrl?: string } = {},
  ): Promise<TaskResultResponse> {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: {
        id: true,
        status: true,
        matchScore: true,
        matchSource: true,
        matchReason: true,
        submitAttemptedAt: true,
        job: { select: { title: true, url: true, platform: true, company: { select: { name: true } } } },
      },
    });
    if (!app) throw new NotFoundException('Application not found');

    if (outcome === 'needs_input' || outcome === 'failed' || outcome === 'external') {
      return this.finishAuto(userId, app, outcome, extra);
    }

    if (outcome === 'skipped') return this.finishSkipped(userId, app, extra.reason);

    if (outcome === 'abandoned') {
      if (!SUBMITTED_FAMILY_STATUSES.includes(app.status)) {
        await this.timeline(applicationId, 'NOTE', 'Skipped in your browser; still waiting in your Inbox');
      }
      return { ok: true, status: app.status };
    }

    if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) return { ok: true, status: app.status, alreadySubmitted: true };

    // Atomic: only the first caller moves the row; never from a terminal/other state.
    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES } },
      data: { ...buildTerminalUpdate({ kind: 'submitted' }, AppState.SUBMITTED) },
    });
    if (res.count === 0) {
      const now = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { status: true } });
      if (now && SUBMITTED_FAMILY_STATUSES.includes(now.status)) return { ok: true, status: now.status, alreadySubmitted: true };
      throw new ConflictException(`Application cannot be marked submitted from status "${now?.status ?? 'unknown'}"`);
    }

    await this.timeline(applicationId, 'SUBMITTED', 'Submitted from your browser' + (pageUrl ? ` (${pageUrl.slice(0, 200)})` : ''));
    await this.prisma.inboxItem.updateMany({
      where: { applicationId, userId, kind: 'login', status: 'open' },
      data: { status: 'answered', resolvedAt: new Date(), response: { acknowledged: true, via: 'extension' } as any },
    });
    await this.notifications.notify(userId, {
      kind: 'applied',
      title: 'Applied from your browser',
      body: app.job ? `${app.job.title}${app.job.company?.name ? ` at ${app.job.company.name}` : ''}` : undefined,
      link: '/applications',
    });
    return { ok: true, status: 'submitted' };
  }

  /**
   * The job page itself says the role is not open to this user (too many years asked, or another graduating batch).
   * The application becomes skipped with lastError "not_eligible" and a plain-English note; no Inbox item is made and
   * any open "sign in" item for it is closed. Never touches a submitted-family or already-terminal row.
   */
  private async finishSkipped(userId: string, app: { id: string; status: string }, reason?: string): Promise<TaskResultResponse> {
    if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) return { ok: true, status: app.status, alreadySubmitted: true };
    const res = await this.prisma.application.updateMany({
      where: { id: app.id, userId, status: { in: [AppStatus.NEEDS_INPUT, AppStatus.MATCHED, AppStatus.QUEUED] }, submitAttemptedAt: null },
      data: skippedUpdate('not_eligible'),
    });
    if (res.count === 0) return { ok: true, status: app.status, ignored: true };
    const why = (reason ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    await this.timeline(app.id, 'SKIPPED', `Skipped: ${why || 'this job is not open to you'}`);
    await this.prisma.inboxItem.updateMany({
      where: { applicationId: app.id, userId, kind: 'login', status: 'open' },
      data: { status: 'answered', resolvedAt: new Date(), response: { acknowledged: true, via: 'extension' } as any },
    });
    return { ok: true, status: 'skipped', reason: 'not_eligible' };
  }

  /**
   * An automatic run ended without a submit. Every task ends in exactly one outcome, using the same semantics as the
   * server runner: park with an Inbox item (questions / captcha / info), pass through finalizeOutcome (a recorded
   * submit attempt can never become a plain failure), and write once with the terminal-write guard.
   */
  private async finishAuto(
    userId: string,
    app: any,
    kind: 'needs_input' | 'failed' | 'external',
    extra: { reason?: string; questions?: InboxQuestion[]; externalUrl?: string },
  ): Promise<TaskResultResponse> {
    if (!this.parking) throw new ConflictException('Parking is not available');
    if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) return { ok: true, status: app.status, alreadySubmitted: true };
    if (app.status !== AppStatus.NEEDS_INPUT) return { ok: true, status: app.status, ignored: true };

    const reason = (extra.reason ?? '').replace(/[^a-z0-9_]/gi, '').slice(0, 60);
    let outcome: RunOutcome;
    if (kind === 'external') {
      const url = (extra.externalUrl ?? '').slice(0, 2048);
      outcome = (
        await this.parking.parkInfo(userId, app, 'external_apply', {
          title: 'This job applies on the company site',
          body: 'LinkedIn sent us to another site for this application. Open it to apply there.',
          payload: { externalUrl: url },
        })
      ).outcome;
    } else if (kind === 'failed') {
      outcome = { kind: 'failed', reason: reason || 'extension_failed', nextRetryAt: null };
    } else if (extra.questions?.length) {
      outcome = (await this.parking.parkQuestions(userId, app, extra.questions)).outcome;
    } else if (reason === 'captcha') {
      outcome = (await this.parking.parkCaptcha(userId, app)).outcome;
    } else if (reason === 'login_wall') {
      outcome = (
        await this.parking.parkInfo(userId, app, 'login_wall', {
          title: 'Sign in to LinkedIn in this browser',
          body: 'LinkedIn asked for a login or verification, so automatic applying stopped. Nothing was submitted.',
        })
      ).outcome;
    } else {
      outcome = { kind: 'needs_input', reason: reason || 'needs_input' };
    }

    let final = finalizeOutcome(outcome, !!app.submitAttemptedAt);
    if (final.kind === 'needs_input' && !final.inboxCreated) final = await this.parking.ensureItem(userId, app, final);

    const res = await this.prisma.application.updateMany({
      where: { ...terminalWriteWhere(app.id, final), userId },
      data: buildTerminalUpdate(final, outcomeToState(final)),
    });
    if (res.count === 0) return { ok: true, status: app.status, ignored: true };

    const label = final.kind === 'submitted' ? '' : 'reason' in final ? final.reason : '';
    await this.timeline(app.id, final.kind === 'failed' ? 'FAILED' : 'NEEDS_INPUT', `From your browser: ${label}`.slice(0, 300));
    if (final.kind !== 'failed') {
      await this.prisma.inboxItem.updateMany({
        where: { applicationId: app.id, userId, kind: 'login', status: 'open' },
        data: { status: 'answered', resolvedAt: new Date(), response: { acknowledged: true, via: 'extension' } as any },
      });
    }
    return { ok: true, status: outcomeToState(final) === 'failed' ? 'failed' : 'needs_input', reason: label };
  }

  async saveJob(userId: string, input: { url: string; title?: string; company?: string }) {
    const parsed = await assertPublicHttpUrl(input.url);
    parsed.hash = '';
    const url = parsed.toString();
    const platform = detectPlatform(url);

    let job = await this.prisma.jobListing.findUnique({ where: { url }, include: { company: true } });
    if (!job) {
      const companyName = input.company?.trim() || parsed.hostname.replace(/^www\./, '');
      let company = await this.prisma.company.findFirst({ where: { name: { equals: companyName, mode: 'insensitive' } } });
      if (!company) company = await this.prisma.company.create({ data: { name: companyName } });
      job = await this.prisma.jobListing.upsert({
        where: { url },
        create: { companyId: company.id, title: input.title?.trim() || 'Saved job', url, platform, description: '' },
        update: {},
        include: { company: true },
      });
    }

    const existing = await this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId: job.id } } });
    if (existing) return { applicationId: existing.id, created: false, status: existing.status, platform: job.platform };

    const app = await this.prisma.application.create({ data: { userId, jobId: job.id, status: AppStatus.MATCHED } });
    await this.timeline(app.id, 'MATCHED', 'Saved from your browser');
    // A saved job has no score yet, and autopilot ignores unscored applications: score it in the background.
    if (this.matching) {
      void this.matching.scoreUnscoredApplications(userId).catch((err) => this.logger.warn(`Scoring saved job failed: ${(err as Error).message}`));
    }
    return { applicationId: app.id, created: true, status: app.status, platform: job.platform };
  }

  private async timeline(applicationId: string, status: string, details: string) {
    try {
      await this.prisma.applicationTimeline.create({ data: { applicationId, status, details, automated: false } });
    } catch (err) {
      this.logger.warn(`timeline write failed: ${(err as Error).message}`);
    }
  }
}

export { LOGIN_WALLED_PLATFORMS };
