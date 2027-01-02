import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AppStatus } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { startOfLocalDay } from '../automation/autopilot-counters';
import { AppState } from '../agents/core/state-machine';
import { buildTerminalUpdate, SUBMITTED_FAMILY_STATUSES } from '../automation/run-outcome';
import { evaluateCandidate, isWithinActiveWindow, nextLocalMidnight } from '../autopilot/autopilot-policy';
import { AutopilotService } from '../autopilot/autopilot.service';
import { whoCanApply } from '../discovery/discovery.util';
import { InboxService } from '../inbox/inbox.service';
import { ALERT_ONLY_SITES, type AlertOnlySite } from '../job-leads/alert-email';
import { JobsService } from '../jobs/jobs.service';
import { rulesProfileOf } from '../matching/rules-profile';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { detectPlatform } from './device-token';
import type { SiteApplyFactsDto, SiteApplyResultDto, SiteApplyStartDto, SiteApplyStatusDto, SiteUnfinishedDto } from './dto/site-apply.dto';
import { ExtensionTasksService, REQUIRES_EXTENSION, SUBMITTABLE_STATUSES } from './extension-tasks.service';

export const SITE_NAMES: Record<AlertOnlySite, string> = { instahyre: 'Instahyre', naukri: 'Naukri', foundit: 'Foundit' };
/** Sites the extension has a script for. */
const BUILT: AlertOnlySite[] = ['instahyre', 'naukri', 'foundit'];
export const SITE_DAILY_LIMIT = 1000;
const GAP_MS = 4 * 60_000;
const HOLD_MS = 24 * 60 * 60_000;
/** An application still under way is left alone for this long. */
const SETTLE_AFTER_MS = 10 * 60_000;
const SETTLE_WITHIN_MS = 30 * 24 * 60 * 60_000;
/** Times one job is begun before it is left to the user. */
const MAX_STARTS = 3;
const startedNote = (site: AlertOnlySite) => `The extension started applying on ${SITE_NAMES[site]}`;

/** Naukri puts the rating, the number of reviews and a badge right behind the company's name. */
export const plainCompany = (name: string) => {
  const end = [name.search(/[0-5]\.\d[\d.]{0,8}K? Reviews/), name.indexOf('Featured staffing consultancy')].filter((i) => i > 0);
  return end.length ? name.slice(0, Math.min(...end)).trim() : name;
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);
const siteCap = (settings: Settings, site: AlertOnlySite): number => {
  const ceiling = Math.min(SITE_DAILY_LIMIT, settings.dailyCap);
  const raw = (settings.perPlatformDailyCap as Record<string, unknown> | null | undefined)?.[site];
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.min(Math.floor(raw), ceiling) : ceiling;
};
export function toSite(v: string): AlertOnlySite {
  const site = ALERT_ONLY_SITES.find((s) => s === v);
  if (!site) throw new NotFoundException('Site not found');
  return site;
}

type Settings = Awaited<ReturnType<AutopilotService['get']>>;
type Db = Pick<Prisma.TransactionClient, 'application' | 'siteApplying'>;

/**
 * Applying on Instahyre, Naukri and Foundit in the user's own signed-in browser. Those sites ban or do not mention such
 * tools, so it is only for accounts whose owner chose every job site from the terminal, and each site stays off until
 * they accept its warning. The server keeps limits and records; it never contacts these sites or holds a login.
 */
@Injectable()
export class SiteApplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
    private readonly tasks: ExtensionTasksService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
    private readonly notifications: NotificationsService,
  ) {}

  private async mayUse(userId: string): Promise<boolean> {
    return !!(await this.prisma.siteAccountSettings.findUnique({ where: { userId }, select: { anySiteAt: true } }))?.anySiteAt;
  }

  async status(userId: string, now = new Date()): Promise<SiteApplyStatusDto[]> {
    const [settings, mayUse] = await Promise.all([this.autopilot.get(userId), this.mayUse(userId)]);
    return Promise.all(ALERT_ONLY_SITES.map((site) => this.check(this.prisma, userId, site, settings, mayUse, now)));
  }

  async facts(userId: string, now = new Date()): Promise<SiteApplyFactsDto> {
    const [sites, settings, prefs, profile, unfinished] = await Promise.all([
      this.status(userId, now),
      this.autopilot.get(userId),
      this.prisma.jobPreference.findUnique({ where: { userId }, select: { maxYearsRequired: true, graduationYears: true } }),
      rulesProfileOf(this.prisma, userId, now),
      this.unfinished(userId, now),
    ]);
    return {
      sites,
      profile: profile && { skills: [...profile.skills], roles: profile.roles, years: profile.years },
      rules: {
        excludeKeywords: strings(settings.excludeKeywords),
        includeKeywords: strings(settings.includeKeywords),
        maxYearsRequired: prefs?.maxYearsRequired ?? null,
        graduationYears: prefs?.graduationYears ?? [],
      },
      unfinished,
    };
  }

  /** What the extension looks up on the site itself before it applies to anything new. */
  private async unfinished(userId: string, now: Date): Promise<SiteUnfinishedDto[]> {
    const before = new Date(now.getTime() - SETTLE_AFTER_MS);
    const rows = await this.prisma.application.findMany({
      where: {
        userId,
        status: AppStatus.NEEDS_INPUT,
        archivedAt: null,
        job: { platform: { in: [...ALERT_ONLY_SITES] } },
        siteApplyStartedAt: { gte: new Date(now.getTime() - SETTLE_WITHIN_MS), lt: before },
        OR: [{ submitAttemptedAt: { lt: before } }, { submitAttemptedAt: null, inboxItems: { none: { kind: 'question', status: 'open' } } }],
      },
      orderBy: { siteApplyStartedAt: 'asc' },
      take: 300,
      select: {
        id: true,
        submitAttemptedAt: true,
        job: { select: { url: true, title: true, platform: true, company: { select: { name: true } } } },
        timeline: { where: { details: { startsWith: 'The extension started applying on ' } }, select: { id: true } },
      },
    });
    return rows
      .filter((a) => a.submitAttemptedAt || a.timeline.length < MAX_STARTS)
      .map((a) => ({ site: toSite(a.job.platform ?? ''), applicationId: a.id, url: a.job.url, title: a.job.title, company: a.job.company.name, pressed: !!a.submitAttemptedAt }));
  }

  async setEnabled(userId: string, site: AlertOnlySite, enabled: boolean, acceptRisk?: boolean): Promise<SiteApplyStatusDto[]> {
    if (enabled && !(BUILT.includes(site) && (await this.mayUse(userId)))) throw new ForbiddenException(`Applying on ${SITE_NAMES[site]} isn’t open for your account.`);
    if (enabled && acceptRisk !== true) throw new BadRequestException(`Read and accept the ${SITE_NAMES[site]} warning first`);
    const onAt = enabled ? new Date() : null;
    await this.prisma.siteApplying.upsert({ where: { userId_site: { userId, site } }, create: { userId, site, onAt }, update: { onAt } });
    await this.audit.record({ userId, actor: userId, action: enabled ? AuditAction.SiteApplyOn : AuditAction.SiteApplyOff, target: userId, meta: { site } });
    return this.status(userId);
  }

  async setSignedIn(userId: string, site: AlertOnlySite, signedIn: boolean) {
    const seen = { signedIn, checkedAt: new Date() };
    await this.prisma.siteApplying.upsert({ where: { userId_site: { userId, site } }, create: { userId, site, ...seen }, update: seen });
    return { ok: true };
  }

  /** `exceptId`: that application is already under way. */
  private async check(db: Db, userId: string, site: AlertOnlySite, settings: Settings, mayUse: boolean, now: Date, exceptId?: string): Promise<SiteApplyStatusDto> {
    const mine = { userId, job: { platform: site }, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const [row, startedToday, last] = await Promise.all([
      db.siteApplying.findUnique({ where: { userId_site: { userId, site } } }),
      db.application.count({ where: { ...mine, siteApplyStartedAt: { gte: startOfLocalDay(now, settings.timezone) } } }),
      db.application.findFirst({ where: { ...mine, siteApplyStartedAt: { not: null } }, orderBy: { siteApplyStartedAt: 'desc' }, select: { siteApplyStartedAt: true } }),
    ]);
    const dailyLimit = siteCap(settings, site);
    const available = mayUse && BUILT.includes(site);
    const base = { site, available, enabled: available && !!row?.onAt, startedToday, dailyLimit, signedIn: row?.signedIn ?? null, checkedAt: row?.checkedAt ?? null };
    const no = (reason: string, nextAllowedAt: Date | null = null): SiteApplyStatusDto => ({ ...base, allowed: false, reason, nextAllowedAt });

    if (!base.enabled) return no(`Applying on ${SITE_NAMES[site]} is off.`);
    if (settings.paused) return no('Autopilot is paused, so nothing is applied to here either.');
    if (row?.holdUntil && row.holdUntil > now) return no(`${SITE_NAMES[site]} showed a human check or a warning, so applying there rests for a day.`, row.holdUntil);
    if (!isWithinActiveWindow(settings, now)) return no('It is outside the hours you set for autopilot.');
    if (startedToday >= dailyLimit) return no(`Today’s limit of ${dailyLimit} is reached.`, nextLocalMidnight(settings.timezone, now));
    const next = last?.siteApplyStartedAt ? new Date(last.siteApplyStartedAt.getTime() + GAP_MS) : null;
    if (next && next > now) return no('It leaves a few minutes between applications.', next);
    return { ...base, allowed: true, reason: '', nextAllowedAt: null };
  }

  private async assertAllowed(db: Db, userId: string, site: AlertOnlySite, settings: Settings, now: Date, exceptId?: string) {
    const c = await this.check(db, userId, site, settings, await this.mayUse(userId), now, exceptId);
    if (!c.allowed) throw new ForbiddenException(c.reason);
  }

  /** Records that the job is about to be applied to, once it passes the user's limits and the rules autopilot follows. */
  async start(userId: string, site: AlertOnlySite, dto: SiteApplyStartDto, now = new Date()): Promise<{ applicationId: string }> {
    if (!/^https:/i.test(dto.url) || detectPlatform(dto.url) !== site) throw new BadRequestException(`That is not a ${SITE_NAMES[site]} job`);
    const settings = await this.autopilot.get(userId);
    await this.assertAllowed(this.prisma, userId, site, settings, now);
    const company = plainCompany(dto.company);
    const verdict = evaluateCandidate(
      // Instahyre uses loose browser-side title + experience matching; on the server keep excluded companies blocked only.
      {
        ...settings,
        paused: false,
        minMatchScore: 0,
        includeKeywords: [],
        ...(site === 'instahyre' ? { excludeKeywords: [], includeCompanies: [] } : {}),
      },
      { matchScore: 100, matchSource: 'user', companyName: company, title: dto.title, description: '', platform: site },
      { appliedToday: 0, appliedTodayByPlatform: {} },
      now,
    );
    if (verdict.decision === 'skip') throw new ForbiddenException(verdict.reason);

    const { applicationId, created } = await this.tasks.saveJob(userId, { url: dto.url, title: dto.title, company });
    if (created) {
      // These sites list jobs in India, where "Work From Home" is a place.
      const location = dto.location?.trim() || null;
      const place = location && /\b(?:work from home|wfh)\b/i.test(location) ? 'Remote, India' : location;
      await this.prisma.jobListing.updateMany({
        where: { applications: { some: { id: applicationId } }, location: null },
        data: { location, ...whoCanApply({ title: dto.title, location: place, description: '' }) },
      });
    }
    const concern = await this.jobs.concern(userId, applicationId);
    // Instahyre lists jobs in India and often names no place, so a job whose country is not known still goes on there.
    if (concern && !(site === 'instahyre' && concern.reason === 'country')) {
      if (created) await this.prisma.application.deleteMany({ where: { id: applicationId, userId, status: AppStatus.MATCHED, submitAttemptedAt: null } });
      throw new ConflictException(concern.message);
    }
    await this.prisma.$transaction(async (tx) => {
      // One start at a time per user, so two tabs cannot both take the last place of the day.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`site-apply:${userId}`}))`;
      await this.assertAllowed(tx, userId, site, settings, now, applicationId);
      const app = await tx.application.findFirstOrThrow({ where: { id: applicationId, userId }, select: { status: true, submitAttemptedAt: true } });
      if (SUBMITTED_FAMILY_STATUSES.includes(app.status) || app.submitAttemptedAt) throw new ConflictException('You have already applied to this job.');
      if (app.status === AppStatus.APPLYING) throw new ConflictException('This application is already being worked on.');
      await tx.application.update({ where: { id: applicationId }, data: { status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION, siteApplyStartedAt: now } });
      await tx.applicationTimeline.create({ data: { applicationId, status: 'NOTE', details: startedNote(site), automated: true } });
    });
    return { applicationId };
  }

  /** Given once, before the extension presses the site's last button. Recorded first, so the job is never applied to twice. */
  async claimSubmit(userId: string, site: AlertOnlySite, applicationId: string, now = new Date()) {
    await this.assertAllowed(this.prisma, userId, site, await this.autopilot.get(userId), now, applicationId);
    const { count } = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT, siteApplyStartedAt: { not: null }, submitAttemptedAt: null, job: { platform: site } },
      data: { submitAttemptedAt: now },
    });
    if (!count) throw new ConflictException(`This may already have been sent. Check it on ${SITE_NAMES[site]} first.`);
    return { ok: true };
  }

  async hold(userId: string, site: AlertOnlySite, reason: 'captcha' | 'warning', now = new Date()) {
    const holdUntil = new Date(now.getTime() + HOLD_MS);
    await this.prisma.siteApplying.upsert({ where: { userId_site: { userId, site } }, create: { userId, site, holdUntil }, update: { holdUntil } });
    await this.audit.record({ userId, actor: userId, action: AuditAction.SiteApplyHeld, target: userId, meta: { site, reason } });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      title: reason === 'captcha' ? `${SITE_NAMES[site]} asks you to prove you are human` : `${SITE_NAMES[site]} shows a warning`,
      body: `We stopped applying there for a day. Open ${SITE_NAMES[site]} and look at it yourself.`,
      link: `/job-sites?site=${site}`,
    });
    return { ok: true };
  }

  async report(userId: string, site: AlertOnlySite, applicationId: string, dto: SiteApplyResultDto, now = new Date()) {
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId, siteApplyStartedAt: { not: null }, job: { platform: site } }, select: { status: true, submitAttemptedAt: true, siteApplyStartedAt: true } });
    if (!app) throw new NotFoundException('Application not found');
    if (dto.outcome === 'submitted') {
      const sentAt = app.submitAttemptedAt ?? app.siteApplyStartedAt;
      if (sentAt && now.getTime() - sentAt.getTime() > SETTLE_AFTER_MS) {
        // Found later in the site's own records: it counts for the day it went out, and is no news to tell.
        const { count } = await this.prisma.application.updateMany({
          where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES } },
          data: { ...buildTerminalUpdate({ kind: 'submitted' }, AppState.SUBMITTED, sentAt), submitAttemptedAt: sentAt },
        });
        if (count) await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'SUBMITTED', details: `${SITE_NAMES[site]} shows that this application went out`, automated: true } });
        return { ok: true };
      }
      await this.tasks.reportResult(userId, applicationId, 'submitted');
      return { ok: true };
    }
    const reason = dto.reason ?? 'error';
    if (SUBMITTABLE_STATUSES.includes(app.status)) {
      if (reason === 'captcha' || reason === 'warning') await this.hold(userId, site, reason, now);
      if (reason === 'question_unanswered' && dto.questions?.length) {
        // Nothing it may ask about, such as a signature: the note below is all there is to say.
        await this.inbox.createQuestionItem(userId, applicationId, dto.questions).catch((e: unknown) => {
          if (!(e instanceof BadRequestException)) throw e;
        });
      }
      // It stopped before anything went out, so the attempt is not used up.
      if (reason === 'question_unanswered' || reason === 'form_changed' || reason === 'not_sent') await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: AppStatus.NEEDS_INPUT }, data: { submitAttemptedAt: null } });
      const name = SITE_NAMES[site];
      const note: Record<typeof reason, string> = {
        captcha: `${name} asked for a human check, so it stopped.`,
        warning: `${name} showed a warning, so it stopped.`,
        login_wall: `${name} asked you to sign in, so it stopped.`,
        question_unanswered: 'It stopped at a question only you can answer.',
        form_changed: 'It stopped because the page did not look as expected.',
        unconfirmed: `It pressed Apply, but ${name} showed no confirmation. Check your applications there. It is not tried again.`,
        not_sent: `${name} does not show this application, so it did not go out.`,
        error: 'It stopped because of an error.',
      };
      await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'NOTE', details: note[reason], automated: true } });
    }
    return { ok: true };
  }
}
