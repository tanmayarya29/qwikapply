import { ForbiddenException, HttpException, HttpStatus, BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditAction, AuditService } from '../audit/audit.service';
import { AppStatus } from '../applications/statuses';
import { isWithinActiveWindow, matchesKeyword } from '../autopilot/autopilot-policy';
import type { PolicySettings } from '../autopilot/autopilot-policy';
import { resolveControls } from '../autopilot/automation-controls';
import { AutopilotService } from '../autopilot/autopilot.service';
import { MatchingService } from '../matching/matching.service';
import { parseJsonArray } from '../matching/matching.logic';
import { PrismaService } from '../prisma/prisma.service';
import { checkEligibility } from '../../common/eligibility';
import { ScanResultsDto } from './dto/extension.dto';
import {
  DAY_MS, MAX_JOBS_PER_POST, ScanLimits, ScanPrefs, ScanSearch, ScanWindow, buildSearches, canonicalLinkedInJobUrl, evaluateScanWindow, pickWindow, scanLimits,
} from './linkedin-scan';

/** A run that already started may keep posting results for this long, whatever the window says. */
const RUN_CONTINUE_MS = 2 * 3600 * 1000;

export interface ScanCounts {
  received: number;
  created: number;
  duplicates: number;
  skipped: number;
}

/** Page furniture the reader can mistake for a company name (nav, skip link, notification badge). Never a real company. */
const CHROME_COMPANY_RE = /^(skip to (main )?content|\d+\+?\s+notifications?|notifications?|home|my network|jobs|messaging|me|for business|premium|linkedin|search|sign in|join now)$/i;
export const isPageChrome = (s: string) => CHROME_COMPANY_RE.test(s.trim());

@Injectable()
export class ExtensionScanService {
  private readonly logger = new Logger(ExtensionScanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly autopilot?: AutopilotService,
    @Optional() private readonly matching?: MatchingService,
  ) {}

  private async device(userId: string, deviceId?: string) {
    if (!deviceId) return null;
    return this.prisma.extensionDevice.findFirst({
      where: { id: deviceId, userId, revokedAt: null },
      select: { id: true, autoApplyConsentedAt: true },
    });
  }

  private async prefs(userId: string): Promise<ScanPrefs & { excludeCompanies: string[]; maxYearsRequired: number | null; graduationYears: number[] }> {
    const p = await this.prisma.jobPreference.findUnique({ where: { userId } });
    return {
      roles: parseJsonArray(p?.keywords),
      locations: parseJsonArray(p?.locations),
      workModes: parseJsonArray(p?.workModes),
      employmentTypes: parseJsonArray(p?.employmentTypes),
      experienceLevel: (p?.experienceLevel as string | undefined) ?? null,
      excludeKeywords: parseJsonArray(p?.excludeKeywords),
      excludeCompanies: parseJsonArray(p?.excludeCompanies),
      experienceLevels: parseJsonArray(p?.experienceLevels),
      postedWithin: p?.postedWithin ?? 'month',
      searchAllCombinations: p?.searchAllCombinations ?? true,
      sendLevelFilter: p?.sendLevelFilter ?? true,
      maxYearsRequired: p?.maxYearsRequired ?? null,
      graduationYears: Array.isArray(p?.graduationYears) ? p.graduationYears : [],
    };
  }

  private async window(userId: string, deviceId: string, consented: boolean, hasSearches: boolean, now: Date, loaded?: unknown): Promise<ScanWindow & { limits: ScanLimits }> {
    const settings = (loaded ?? (this.autopilot ? await this.autopilot.get(userId) : null)) as (PolicySettings & { paused: boolean }) | null;
    const limits = scanLimits(settings as any);
    const recent = await this.prisma.extensionScan.findMany({
      where: { deviceId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
      select: { runId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const w = evaluateScanWindow({
      consented,
      autopilotPaused: !!settings?.paused,
      withinActiveHours: settings ? isWithinActiveWindow(settings, now) : true,
      hasSearches,
      recent,
      now,
      limits,
    });
    return { ...w, limits };
  }

  /**
   * The searches this browser should run now: the next `scanSearches` combinations of the user's roles x places,
   * starting at the stored cursor and wrapping around. The cursor moves on only when this plan is allowed, so
   * successive scans walk through all combinations; the compare-and-set keeps two simultaneous plans from skipping.
   * `advance: false` (GET ?peek=1) only reads: the popup uses it to show limits without using up a window.
   */
  async plan(userId: string, deviceId?: string, opts: { advance?: boolean } = {}) {
    const device = await this.device(userId, deviceId);
    const now = new Date();
    const settings = this.autopilot ? await this.autopilot.get(userId) : null;
    const controls = resolveControls(settings as any);
    const all = buildSearches(await this.prefs(userId));
    const rawCursor = Math.max(0, Math.floor(Number((settings as any)?.scanCursor) || 0));
    const pick = pickWindow(all, rawCursor, controls.scanSearches);
    const w = await this.window(userId, device?.id ?? '', !!device?.autoApplyConsentedAt, all.length > 0, now, settings);
    if (opts.advance !== false && w.allowed && settings && pick.nextCursor !== rawCursor) {
      await this.prisma.autopilotSettings
        .updateMany({ where: { userId, scanCursor: rawCursor }, data: { scanCursor: pick.nextCursor } })
        .catch((err) => this.logger.warn(`scan cursor update failed: ${(err as Error).message}`));
    }
    return {
      searches: pick.searches,
      totalCombinations: pick.total,
      cursor: pick.cursor,
      coveredSoFar: pick.coveredSoFar,
      limits: w.limits,
      extensionTabs: controls.extensionTabs,
      scanParallel: controls.scanParallel,
      allowed: w.allowed,
      code: w.code,
      reason: w.reason,
      nextAllowedAt: w.nextAllowedAt,
      scansToday: w.scansToday,
      lastScanAt: w.lastScanAt,
    };
  }

  async saveResults(userId: string, deviceId: string | undefined, dto: ScanResultsDto): Promise<ScanCounts> {
    const device = await this.device(userId, deviceId);
    if (!device?.autoApplyConsentedAt) throw new ForbiddenException('Turn on auto-apply for this browser before scanning LinkedIn');
    if (dto.jobs.length > MAX_JOBS_PER_POST) throw new BadRequestException(`At most ${MAX_JOBS_PER_POST} jobs per request`);

    // Every URL must be a LinkedIn job page. One bad URL rejects the request: the extension never sends anything else.
    const parsed = dto.jobs.map((j) => ({ j, c: canonicalLinkedInJobUrl(j.url) }));
    const bad = parsed.find((p) => !p.c || p.c.id !== p.j.externalId);
    if (bad) throw new BadRequestException('Only https://www.linkedin.com/jobs/view/<id> job links are accepted');

    const now = new Date();
    const runId = dto.runId ?? randomUUID();
    const inFlight = dto.runId
      ? await this.prisma.extensionScan.findFirst({
          where: { deviceId: device.id, runId, createdAt: { gt: new Date(now.getTime() - RUN_CONTINUE_MS) } },
          select: { id: true },
        })
      : null;
    if (!inFlight) {
      const w = await this.window(userId, device.id, true, true, now);
      if (!w.allowed) {
        const status = w.code === 'daily_cap' || w.code === 'min_gap' ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.FORBIDDEN;
        throw new HttpException(w.reason, status);
      }
    }

    const prefs = await this.prefs(userId);
    const settings = this.autopilot ? ((await this.autopilot.get(userId)) as unknown as PolicySettings) : null;
    const excludeKeywords = [...prefs.excludeKeywords, ...parseJsonArray(settings?.excludeKeywords)];
    const excludeCompanies = [...prefs.excludeCompanies, ...parseJsonArray(settings?.excludeCompanies)].map((c) => c.trim().toLowerCase());

    const counts: ScanCounts = { received: dto.jobs.length, created: 0, duplicates: 0, skipped: 0 };
    const companies = new Map<string, string>();
    const seen = new Set<string>();

    for (const { j, c } of parsed) {
      const canon = c!;
      if (seen.has(canon.id)) {
        counts.duplicates++;
        continue;
      }
      seen.add(canon.id);
      const company = j.company.trim();
      if (!j.isEasyApply || !company || !j.title.trim() || isPageChrome(company)) {
        counts.skipped++;
        continue;
      }
      if (excludeCompanies.some((e) => e && company.toLowerCase() === e) || excludeKeywords.some((k) => matchesKeyword(j.title, k))) {
        counts.skipped++;
        continue;
      }
      // Title-only eligibility (seniority words, a graduation batch in the title); the description is checked later.
      if (!checkEligibility({ title: j.title }, { maxYearsRequired: prefs.maxYearsRequired, graduationYears: prefs.graduationYears }).eligible) {
        counts.skipped++;
        continue;
      }
      try {
        const jobId = await this.upsertListing(canon, j, company, companies);
        const existing = await this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId } }, select: { id: true } });
        if (existing) {
          counts.duplicates++;
          continue;
        }
        const app = await this.prisma.application.create({ data: { userId, jobId, status: AppStatus.MATCHED } });
        counts.created++;
        await this.prisma.applicationTimeline
          .create({ data: { applicationId: app.id, status: 'MATCHED', details: 'Found by your LinkedIn scan', automated: false } })
          .catch((err) => this.logger.warn(`timeline write failed: ${(err as Error).message}`));
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') counts.duplicates++;
        else {
          this.logger.warn(`scan job skipped: ${(err as Error).message}`);
          counts.skipped++;
        }
      }
    }

    await this.prisma.extensionScan.create({
      data: { userId, deviceId: device.id, runId, searchId: dto.searchId, ...counts },
    });
    await this.audit.record({
      userId,
      actor: userId,
      action: AuditAction.ExtensionLinkedInScan,
      target: device.id,
      meta: { searchId: dto.searchId, ...counts, ...(dto.diag ? { diag: dto.diag } : {}) },
    });

    if (counts.created > 0) this.triggerMatching(userId);
    return counts;
  }

  /** Background: score the new applications; never blocks or fails the scan response. */
  private triggerMatching(userId: string) {
    if (!this.matching) return;
    void this.matching
      .scoreUnscoredApplications(userId)
      .catch((err) => this.logger.warn(`Scoring after scan failed for ${userId}: ${(err as Error).message}`));
    void this.matching.requestRun(userId).catch(() => undefined);
  }

  private async upsertListing(
    canon: { id: string; url: string },
    j: { title: string; location?: string },
    companyName: string,
    cache: Map<string, string>,
  ): Promise<string> {
    const existing = await this.prisma.jobListing.findUnique({ where: { url: canon.url }, select: { id: true } });
    if (existing) return existing.id;
    const key = companyName.toLowerCase();
    let companyId = cache.get(key);
    if (!companyId) {
      let company = await this.prisma.company.findFirst({ where: { name: { equals: companyName, mode: 'insensitive' } } });
      if (!company) company = await this.prisma.company.create({ data: { name: companyName } });
      companyId = company.id;
      cache.set(key, companyId);
    }
    const job = await this.prisma.jobListing.upsert({
      where: { url: canon.url },
      create: {
        companyId,
        title: j.title.trim(),
        url: canon.url,
        platform: 'linkedin',
        externalId: canon.id,
        location: j.location?.trim() || null,
        description: '',
      },
      update: {},
    });
    return job.id;
  }

  /** Last scan run of each device, for GET /extension/devices. */
  async lastScans(deviceIds: string[]): Promise<Map<string, { at: Date; counts: ScanCounts }>> {
    const out = new Map<string, { at: Date; counts: ScanCounts }>();
    if (!deviceIds.length) return out;
    const rows = await this.prisma.extensionScan.findMany({
      where: { deviceId: { in: deviceIds } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    for (const id of deviceIds) {
      const mine = rows.filter((r) => r.deviceId === id);
      if (!mine.length) continue;
      const run = mine.filter((r) => r.runId === mine[0].runId);
      out.set(id, {
        at: mine[0].createdAt,
        counts: run.reduce<ScanCounts>(
          (a, r) => ({ received: a.received + r.received, created: a.created + r.created, duplicates: a.duplicates + r.duplicates, skipped: a.skipped + r.skipped }),
          { received: 0, created: 0, duplicates: 0, skipped: 0 },
        ),
      });
    }
    return out;
  }
}
