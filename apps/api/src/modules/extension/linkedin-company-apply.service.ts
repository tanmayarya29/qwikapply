import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AtsRegistry } from '../ats/ats.registry';
import { maySubmitOn, noToolsOn, withoutTracking } from '../ats/apply-sites';
import { reach } from '../../common/remote-reach';
import { AppStatus } from '../applications/statuses';
import { isWithinActiveWindow } from '../autopilot/autopilot-policy';
import { AutopilotService } from '../autopilot/autopilot.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { InboxService } from '../inbox/inbox.service';
import { canonicalJobUrl } from '../job-leads/alert-email';
import { takePosting } from '../job-sites/take-posting';
import { STARTED_OR_SENT, holdsCompany } from '../jobs/same-job';
import { JobsService } from '../jobs/jobs.service';
import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { PrismaService } from '../prisma/prisma.service';
import type { LinkedInCompanyApplyDto, LinkedInKeepDto } from './dto/extension.dto';
import { ExtensionTasksService, REQUIRES_EXTENSION } from './extension-tasks.service';
import { EASY_APPLY_SWITCH } from './easy-apply.service';

/** Below this the extension passes a job by (GOOD_FIT there). */
export const MIN_KEEP_SCORE = 60;
/** Jobs a day put on the user's list to finish, so it stays one they can get through. */
export const KEEP_PER_DAY = 1000;
const KEPT = 'LinkedIn showed you this job. Its form is on the company’s own site.';

/**
 * Many LinkedIn jobs take applications on the company's own job board. When the user has such a job open and asks for
 * it, the application goes to that board like any other. Nothing here contacts LinkedIn.
 */
@Injectable()
export class LinkedInCompanyApplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ats: AtsRegistry,
    private readonly discovery: DiscoveryService,
    private readonly jobs: JobsService,
    private readonly autopilot: AutopilotService,
    private readonly tasks: ExtensionTasksService,
    private readonly inbox: InboxService,
  ) {}

  /** Whether the address behind LinkedIn's Apply button is a posting the app can apply to by itself. */
  canApply(applyUrl?: string): boolean {
    return !!applyUrl && maySubmitOn(applyUrl) && !!this.ats.forUrl(applyUrl)?.parseUrl(applyUrl)?.jobId;
  }

  async apply(userId: string, dto: LinkedInCompanyApplyDto, now = new Date()): Promise<{ applicationId: string }> {
    if (canonicalJobUrl(dto.url)?.source !== 'linkedin') throw new BadRequestException('Open a LinkedIn job page first');
    if (dto.auto) await this.mayActAlone(userId, dto.company, now);
    if (!this.canApply(dto.applyUrl)) throw new BadRequestException('We can’t apply on this company’s site. Open the form there instead.');
    const posting = await this.discovery.addPosting(dto.applyUrl, dto.company ?? '', now);
    if (!posting) throw new NotFoundException('The company has closed this job on its own site.');
    const taken = await takePosting(this.prisma, userId, posting.id, dto.auto ? 'Found on LinkedIn' : 'From a LinkedIn job you opened', now);
    // The visa, one-per-company and same-role rules apply here too, and refuse with a reason.
    await this.jobs.apply(userId, taken.applicationId);
    return taken;
  }

  /**
   * A job that fits, found by the extension working by itself, with its form on a site where only the user presses Submit.
   * It joins their list to finish, and referrals can start for it. null when they already have it.
   */
  async keep(userId: string, dto: LinkedInKeepDto, now = new Date()): Promise<{ applicationId: string | null }> {
    if (canonicalJobUrl(dto.url)?.source !== 'linkedin') throw new BadRequestException('Open a LinkedIn job page first');
    const settings = await this.mayActAlone(userId, dto.company, now);
    const none = { applicationId: null };
    if (dto.score < MIN_KEEP_SCORE || noToolsOn(dto.applyUrl)) return none;
    const url = withoutTracking(dto.applyUrl);
    const sameCompany = { userId, job: { company: { name: { equals: dto.company.trim(), mode: 'insensitive' as const } } } };
    const [mine, sent, today] = await Promise.all([
      this.prisma.application.count({ where: { OR: [{ userId, job: { url } }, { ...sameCompany, job: { ...sameCompany.job, title: { equals: dto.title.trim(), mode: 'insensitive' } } }] } }),
      settings.companyCooldownDays > 0 ? this.prisma.application.count({ where: { AND: [sameCompany, STARTED_OR_SENT, holdsCompany(settings.companyCooldownDays, now)] } }) : 0,
      this.prisma.applicationTimeline.count({ where: { application: { userId }, details: KEPT, createdAt: { gte: new Date(now.getTime() - 86_400_000) } } }),
    ]);
    if (mine || sent || today >= KEEP_PER_DAY) return none;

    const { applicationId, created } = await this.tasks.saveJob(userId, {
      url, title: dto.title, company: dto.company, location: dto.location, countries: reach({ title: dto.title, location: dto.location }),
      fit: { score: dto.score, reason: dto.reason ?? null }, note: KEPT,
    });
    if (!created) return none;
    await this.prisma.application.update({ where: { id: applicationId }, data: { status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION } });
    await this.inbox.createItem(userId, {
      kind: 'login',
      title: `Finish in your browser: ${dto.title} at ${dto.company}`,
      applicationId,
      payload: { url, reason: 'site_not_allowed', message: 'LinkedIn showed you this job, and it fits. Open it to fill the form, then send it yourself. Nothing was submitted.' },
    });
    return { applicationId };
  }

  /** The extension may take jobs by itself only while the user has that on, within active hours, and never at a company they keep out. */
  private async mayActAlone(userId: string, company?: string, now = new Date()) {
    const [settings, sw] = await Promise.all([
      this.autopilot.get(userId),
      this.prisma.featureSwitch.findUnique({ where: { key: EASY_APPLY_SWITCH }, select: { enabled: true } }),
    ]);
    if (sw && !sw.enabled) throw new ForbiddenException('LinkedIn Easy Apply is switched off right now.');
    if (!settings.linkedinApplyEnabled || !settings.linkedinConsentAt || !settings.linkedinAutoAt || settings.paused) throw new ForbiddenException('Applying by itself is off.');
    if (settings.pausedAgents?.includes('linkedin')) throw new ForbiddenException('You paused the LinkedIn agent.');
    if (settings.linkedinHoldUntil && settings.linkedinHoldUntil > now) throw new ForbiddenException('LinkedIn is resting after a human check or warning.');
    if (!isWithinActiveWindow(settings, now)) throw new ForbiddenException('It is outside your active hours.');
    if (isExcludedCompany(settings.excludeCompanies, company)) throw new ForbiddenException('You keep this company out.');
    return settings;
  }
}
