import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AppStatus } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { startOfLocalDay } from '../automation/autopilot-counters';
import { SUBMITTED_FAMILY_STATUSES } from '../automation/run-outcome';
import { resolveControls } from '../autopilot/automation-controls';
import { evaluateCandidate, isWithinActiveWindow, nextLocalMidnight } from '../autopilot/autopilot-policy';
import { AutopilotService } from '../autopilot/autopilot.service';
import { InboxService } from '../inbox/inbox.service';
import { canonicalJobUrl } from '../job-leads/alert-email';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { EasyApplyResultDto, EasyApplyStartDto, LinkedInRunDto } from './dto/extension.dto';
import type { EasyApplyStatusDto, LinkedInLastRunDto } from './dto/extension-response.dto';
import { ExtensionTasksService, REQUIRES_EXTENSION, SUBMITTABLE_STATUSES } from './extension-tasks.service';

export const EASY_APPLY_SWITCH = 'linkedin_easy_apply';
/** How long Easy Apply rests after LinkedIn shows a human check or a warning. */
export const HOLD_MS = 24 * 60 * 60 * 1000;

const STOP_NOTES: Record<NonNullable<EasyApplyResultDto['reason']>, string> = {
  captcha: 'LinkedIn asked for a human check, so filling stopped. Easy Apply rests for a day.',
  warning: 'LinkedIn showed a warning, so filling stopped. Easy Apply rests for a day.',
  login_wall: 'LinkedIn asked you to sign in, so filling stopped.',
  question_unanswered: 'Filling stopped at a question only you can answer.',
  resume_unavailable: 'Filling stopped because there is no resume file to attach.',
  resume_upload_failed: 'Filling stopped because the resume could not be attached.',
  form_changed: 'Filling stopped because the form did not look as expected.',
  closed: 'The form was closed before it was sent.',
  unconfirmed: 'Submit was pressed, but LinkedIn showed no confirmation. Check it under “My jobs” on LinkedIn. It is not tried again.',
  error: 'Filling stopped because of an error.',
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

type Db = Pick<Prisma.TransactionClient, 'application'>;

/**
 * LinkedIn Easy Apply in the user's own browser. They open a job, ask for its form to be filled and press Submit, or they
 * allow the extension to do all three by itself. Each is off until the user accepts that LinkedIn bans this. The server
 * only keeps limits and records; it never holds a LinkedIn password or cookie and never contacts LinkedIn.
 */
@Injectable()
export class EasyApplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
    private readonly tasks: ExtensionTasksService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
    private readonly notifications: NotificationsService,
  ) {}

  async getSwitch() {
    const row = await this.prisma.featureSwitch.findUnique({ where: { key: EASY_APPLY_SWITCH } });
    return { enabled: row?.enabled ?? true, updatedAt: row?.updatedAt ?? null };
  }

  async setSwitch(adminId: string, enabled: boolean) {
    const row = await this.prisma.featureSwitch.upsert({
      where: { key: EASY_APPLY_SWITCH },
      create: { key: EASY_APPLY_SWITCH, enabled, updatedBy: adminId },
      update: { enabled, updatedBy: adminId },
    });
    await this.audit.record({ userId: null, actor: `admin:${adminId}`, action: AuditAction.EasyApplySwitch, meta: { enabled } });
    return { enabled: row.enabled, updatedAt: row.updatedAt };
  }

  async setEnabled(userId: string, enabled: boolean, acceptRisk?: boolean) {
    if (enabled && acceptRisk !== true) throw new BadRequestException('Read and accept the LinkedIn warning first');
    await this.autopilot.get(userId); // creates the row on first use
    await this.prisma.autopilotSettings.update({
      where: { userId },
      data: enabled ? { linkedinApplyEnabled: true, linkedinConsentAt: new Date() } : { linkedinApplyEnabled: false, linkedinConsentAt: null, linkedinAutoAt: null, linkedinReachAt: null },
    });
    await this.audit.record({ userId, actor: userId, action: enabled ? AuditAction.EasyApplyOn : AuditAction.EasyApplyOff, target: userId });
    return this.status(userId);
  }

  /** The extension opens jobs and presses Submit by itself, within the same limits. */
  async setAuto(userId: string, enabled: boolean, acceptRisk?: boolean) {
    if (enabled && acceptRisk !== true) throw new BadRequestException('Read and accept the LinkedIn warning first');
    const settings = await this.autopilot.get(userId);
    if (enabled && !(settings.linkedinApplyEnabled && settings.linkedinConsentAt)) throw new BadRequestException('Turn on Easy Apply first');
    await this.prisma.autopilotSettings.update({ where: { userId }, data: { linkedinAutoAt: enabled ? new Date() : null } });
    await this.audit.record({ userId, actor: userId, action: enabled ? AuditAction.EasyApplyAutoOn : AuditAction.EasyApplyAutoOff, target: userId });
    return this.status(userId);
  }

  /** `url`: the job the user has open. Its own start does not count against it, as in start(). */
  async status(userId: string, now = new Date(), url?: string): Promise<EasyApplyStatusDto> {
    const open = url ? canonicalJobUrl(url)?.url : undefined;
    const [settings, prefs, known] = await Promise.all([
      this.autopilot.get(userId),
      this.prisma.jobPreference.findUnique({ where: { userId }, select: { maxYearsRequired: true, graduationYears: true } }),
      open ? this.prisma.application.findFirst({ where: { userId, job: { url: open } }, select: { id: true } }) : null,
    ]);
    const check = await this.check(this.prisma, userId, settings, now, known?.id);
    const auto = check.enabled && !!settings.linkedinAutoAt;
    const autoNow = auto && check.allowed && !settings.paused && isWithinActiveWindow(settings, now);
    return {
      ...check,
      auto,
      autoNow,
      retryUrl: autoNow ? await this.answeredSince(userId) : null,
      lastRun: (settings.linkedinLastRun as unknown as LinkedInLastRunDto | null) ?? null,
      rules: resolveControls(settings).linkedinOnlyMatching
        ? {
            excludeKeywords: strings(settings.excludeKeywords),
            includeKeywords: strings(settings.includeKeywords),
            maxYearsRequired: prefs?.maxYearsRequired ?? null,
            graduationYears: prefs?.graduationYears ?? [],
          }
        : null,
    };
  }

  /** A form that stopped at questions the user has answered in the Inbox since. Tried once more for each answer. */
  private async answeredSince(userId: string): Promise<string | null> {
    const apps = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        status: AppStatus.NEEDS_INPUT,
        submitAttemptedAt: null,
        easyApplyStartedAt: { not: null },
        job: { isActive: true },
        AND: [{ inboxItems: { some: { kind: 'question', status: 'answered' } } }, { inboxItems: { none: { kind: 'question', status: 'open' } } }],
      },
      orderBy: { easyApplyStartedAt: 'desc' },
      take: 20,
      select: { easyApplyStartedAt: true, job: { select: { url: true } }, inboxItems: { where: { kind: 'question', status: 'answered' }, select: { resolvedAt: true } } },
    });
    return apps.find((a) => a.inboxItems.some((i) => i.resolvedAt && i.resolvedAt > a.easyApplyStartedAt!))?.job.url ?? null;
  }

  /** Switches first, then the hold, the daily limit and the pause. `exceptId`: that application is already under way. */
  private async check(
    db: Db,
    userId: string,
    settings: Awaited<ReturnType<AutopilotService['get']>>,
    now: Date,
    exceptId?: string,
  ): Promise<Omit<EasyApplyStatusDto, 'rules' | 'lastRun' | 'auto' | 'autoNow' | 'retryUrl'>> {
    const controls = resolveControls(settings);
    const dailyLimit = Math.min(controls.linkedinDailyCap, settings.dailyCap);
    const others = { userId, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const [{ enabled: available }, startedToday, last] = await Promise.all([
      this.getSwitch(),
      db.application.count({ where: { ...others, easyApplyStartedAt: { gte: startOfLocalDay(now, settings.timezone) } } }),
      db.application.findFirst({
        where: { ...others, easyApplyStartedAt: { not: null } },
        orderBy: { easyApplyStartedAt: 'desc' },
        select: { easyApplyStartedAt: true },
      }),
    ]);
    const enabled = settings.linkedinApplyEnabled && !!settings.linkedinConsentAt;
    const base = { available, enabled, startedToday, dailyLimit };
    const no = (code: string, reason: string, nextAllowedAt: Date | null = null) => ({ ...base, allowed: false, code, reason, nextAllowedAt });

    if (!available) return no('stopped_for_everyone', 'Easy Apply is switched off for everyone right now.');
    if (!enabled) return no('off', 'Easy Apply is off. Turn it on in Settings.');
    if (settings.pausedAgents?.includes('linkedin')) return no('paused', 'You paused the LinkedIn agent. Turn it back on under Agents.');
    if (settings.linkedinHoldUntil && settings.linkedinHoldUntil > now) {
      return no('held', 'LinkedIn showed a human check or a warning, so Easy Apply is resting for a day.', settings.linkedinHoldUntil);
    }
    if (startedToday >= dailyLimit) {
      return no('daily_limit', `You have reached your limit of ${dailyLimit} for today.`, nextLocalMidnight(settings.timezone, now));
    }
    const next = last?.easyApplyStartedAt ? new Date(last.easyApplyStartedAt.getTime() + controls.linkedinMinGapSeconds * 1000) : null;
    if (next && next > now) {
      return no('too_soon', `Your settings leave ${Math.round(controls.linkedinMinGapSeconds / 60)} minutes between applications.`, next);
    }
    return { ...base, allowed: true, code: 'ok', reason: '', nextAllowedAt: null };
  }

  /**
   * Records that the form of the job the user has open is about to be filled. Asking again for the same job on the
   * same day carries on with it: it does not count twice, but the switches still apply.
   */
  async start(userId: string, dto: EasyApplyStartDto, now = new Date()) {
    const job = canonicalJobUrl(dto.url);
    if (job?.source !== 'linkedin') throw new BadRequestException('Open a LinkedIn job page first');
    const settings = await this.autopilot.get(userId);
    // Refuse before anything is saved; the locked check below is the one that counts.
    const known = await this.prisma.application.findFirst({ where: { userId, job: { url: job.url } }, select: { id: true } });
    this.assertAllowed(await this.check(this.prisma, userId, settings, now, known?.id));
    await this.assertFits(userId, settings, dto, now, known?.id);

    const { applicationId } = await this.tasks.saveJob(userId, { url: job.url, title: dto.title, company: dto.company });
    await this.prisma.$transaction(async (tx) => {
      // One start at a time per user, so two tabs cannot both take the last place of the day.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`easy-apply:${userId}`}))`;
      this.assertAllowed(await this.check(tx, userId, settings, now, applicationId));
      const app = await tx.application.findFirstOrThrow({ where: { id: applicationId, userId }, select: { status: true, submitAttemptedAt: true } });
      if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) throw new ConflictException('You have already applied to this job.');
      if (app.status === AppStatus.APPLYING) throw new ConflictException('This application is already being worked on.');
      if (app.submitAttemptedAt) throw new ConflictException('This may already have been sent. Check it on LinkedIn first.');
      await tx.application.update({
        where: { id: applicationId },
        data: { status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION, easyApplyStartedAt: now },
      });
      await tx.applicationTimeline.create({
        data: { applicationId, status: 'NOTE', details: settings.linkedinAutoAt ? 'The extension started on the Easy Apply form' : 'You asked the extension to fill the Easy Apply form', automated: !!settings.linkedinAutoAt },
      });
    });
    return { applicationId };
  }

  private assertAllowed(c: { allowed: boolean; reason: string }) {
    if (!c.allowed) throw new ForbiddenException(c.reason);
  }

  /** Company and title rules. The browser checks the rules that need the full description, which is never sent here. */
  private async assertFits(userId: string, settings: Awaited<ReturnType<AutopilotService['get']>>, dto: EasyApplyStartDto, now: Date, exceptId?: string) {
    if (!resolveControls(settings).linkedinOnlyMatching) return;
    const company = dto.company?.trim();
    const last = company
      ? await this.prisma.application.findFirst({
          where: { userId, appliedAt: { not: null }, job: { company: { name: { equals: company, mode: 'insensitive' } } }, ...(exceptId ? { id: { not: exceptId } } : {}) },
          orderBy: { appliedAt: 'desc' },
          select: { appliedAt: true },
        })
      : null;
    if (last?.appliedAt && settings.companyCooldownDays > 0) {
      const until = last.appliedAt.getTime() + settings.companyCooldownDays * 86_400_000;
      if (until > now.getTime()) throw new ForbiddenException(`You applied to ${company} recently. To fill it anyway, turn off "Only jobs that fit" in Settings.`);
    }
    const verdict = evaluateCandidate(
      {
        ...settings,
        paused: false,
        minMatchScore: 0,
        // Needs the description, so the browser decides.
        includeKeywords: [],
        ...(company ? {} : { includeCompanies: [] }),
      },
      { matchScore: 100, matchSource: 'user', companyName: company ?? '', title: dto.title ?? '', description: '', platform: 'linkedin' },
      { appliedToday: 0, appliedTodayByPlatform: {} },
      now,
    );
    if (verdict.decision === 'skip') throw new ForbiddenException(`${verdict.reason}. To fill it anyway, turn off "Only jobs that fit" in Settings.`);
  }

  /**
   * Given once, before the extension presses Submit. The attempt is recorded first, so whatever happens next, this
   * application is never sent a second time.
   */
  async claimSubmit(userId: string, applicationId: string, now = new Date()) {
    const settings = await this.autopilot.get(userId);
    if (!settings.linkedinAutoAt) throw new ForbiddenException('Sending by itself is off. Check the form and press Submit yourself.');
    if (settings.paused) throw new ForbiddenException('Autopilot is paused.');
    if (!isWithinActiveWindow(settings, now)) throw new ForbiddenException('It is outside your active hours.');
    this.assertAllowed(await this.check(this.prisma, userId, settings, now, applicationId));
    const { count } = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT, easyApplyStartedAt: { not: null }, submitAttemptedAt: null },
      data: { submitAttemptedAt: now },
    });
    if (!count) throw new ConflictException('This may already have been sent. Check it on LinkedIn first.');
    return { ok: true };
  }

  /** LinkedIn showed a human check or a warning: everything on LinkedIn rests for a day, and the user hears about it. */
  /** Kept for the user to see what the extension did while they were not looking. */
  async lastRun(userId: string, dto: LinkedInRunDto, now = new Date()) {
    const run = { at: now.toISOString(), note: dto.note, jobs: dto.jobs.map(({ title, company, why }) => ({ title, company, why })) };
    await this.prisma.autopilotSettings.update({ where: { userId }, data: { linkedinLastRun: run } });
  }

  async hold(userId: string, reason: 'captcha' | 'warning', applicationId?: string, now = new Date()) {
    await this.prisma.autopilotSettings.update({ where: { userId }, data: { linkedinHoldUntil: new Date(now.getTime() + HOLD_MS) } });
    await this.audit.record({ userId, actor: userId, action: AuditAction.EasyApplyHeld, target: applicationId, meta: { reason } });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      title: reason === 'captcha' ? 'LinkedIn asks you to prove you are human' : 'LinkedIn shows a warning',
      body: 'We stopped everything on LinkedIn for a day. Open LinkedIn and look at it yourself.',
      link: '/linkedin?tab=easy-apply',
    });
  }

  async report(userId: string, applicationId: string, dto: EasyApplyResultDto, now = new Date()) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId, easyApplyStartedAt: { not: null } },
      select: { status: true },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (dto.outcome === 'submitted') {
      await this.tasks.reportResult(userId, applicationId, 'submitted');
      return { ok: true };
    }
    const reason = dto.outcome === 'stopped' ? (dto.reason ?? 'error') : null;
    if (SUBMITTABLE_STATUSES.includes(app.status)) {
      if (reason === 'captcha' || reason === 'warning') {
        await this.hold(userId, reason, applicationId, now);
      }
      if (reason === 'question_unanswered' && dto.questions?.length) {
        // Nothing it may ask about, such as a signature: the note below is all there is to say.
        await this.inbox.createQuestionItem(userId, applicationId, dto.questions).catch((e: unknown) => {
          if (!(e instanceof BadRequestException)) throw e;
        });
      }
      await this.prisma.applicationTimeline.create({
        data: {
          applicationId,
          status: 'NOTE',
          details: reason ? STOP_NOTES[reason] : 'The form is filled and waits for you to check it and press Submit',
          automated: false,
        },
      });
    }
    return { ok: true };
  }
}
