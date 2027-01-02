import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AppStatus } from '../applications/statuses';
import { AtsRegistry } from '../ats/ats.registry';
import { SUBMITTED_FAMILY_STATUSES, SUBMIT_UNCONFIRMED } from '../automation/run-outcome';
import { AutopilotService } from '../autopilot/autopilot.service';
import { PrismaService } from '../prisma/prisma.service';
import { maySubmitOn, noToolsOn, withoutTracking } from '../ats/apply-sites';
import { detectPlatform } from './device-token';
import type { PageCheckDto, PageResultDto, PageStartDto } from './dto/extension.dto';
import type { PageStartedDto } from './dto/extension-response.dto';
import { ExtensionTasksService, REQUIRES_EXTENSION, SUBMITTABLE_STATUSES } from './extension-tasks.service';

/**
 * Applying on any application page the user has open. The extension fills the form and shows what it filled; the user
 * then submits on the site, or, where the site's terms allow it, tells the extension to press Submit for this one.
 */
@Injectable()
export class PageApplyService {
  private readonly logger = new Logger(PageApplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ats: AtsRegistry,
    private readonly autopilot: AutopilotService,
    private readonly tasks: ExtensionTasksService,
  ) {}

  /** The user asked for the form on this page to be filled. */
  async start(userId: string, dto: PageStartDto): Promise<PageStartedDto> {
    if (detectPlatform(dto.url) === 'linkedin') throw new BadRequestException('Use Easy Apply filling for LinkedIn jobs');
    if (noToolsOn(dto.url)) throw new BadRequestException('This site does not allow tools like QwikApply, so fill this one yourself.');
    const url = await this.knownJobUrl(dto.url);
    const { applicationId } = await this.tasks.saveJob(userId, { url, title: dto.title, company: dto.company });
    const app = await this.prisma.application.findFirstOrThrow({ where: { id: applicationId, userId }, select: { status: true, submitAttemptedAt: true } });
    if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) throw new ConflictException('You have already applied to this job.');
    if (app.submitAttemptedAt) throw new ConflictException('This application may already have been sent. Check with the company before sending it again.');

    // Parked for the browser, so our own servers do not send the same application meanwhile.
    const claimed = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: { notIn: [AppStatus.APPLYING, ...SUBMITTED_FAMILY_STATUSES] }, submitAttemptedAt: null },
      data: { status: AppStatus.NEEDS_INPUT, lastError: REQUIRES_EXTENSION },
    });
    if (!claimed.count) throw new ConflictException('This application is already being worked on.');
    await this.note(applicationId, 'You asked the extension to fill the form on the company’s page');

    const why = await this.cannotSubmit(userId, dto.url);
    return { applicationId, maySubmit: !why, fillOnlyReason: why };
  }

  private async cannotSubmit(userId: string, url: string): Promise<string | null> {
    if (!maySubmitOn(url)) return 'QwikApply only fills on this site. Press the site’s own button to send it.';
    if ((await this.autopilot.get(userId)).dryRun) return 'Dry run is on in Settings, so QwikApply won’t press Submit.';
    return null;
  }

  /**
   * Taken once, right before the extension presses Submit for the user. The mark stays until the result is known, so a
   * second tab, a reload or our own servers cannot send the application twice.
   */
  async claimSubmit(userId: string, applicationId: string, url: string, round = false) {
    const why = await this.cannotSubmit(userId, url);
    if (why) throw new ForbiddenException(why);
    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES }, submitAttemptedAt: null },
      data: { submitAttemptedAt: new Date() },
    });
    if (!res.count) throw new ConflictException('This application was already sent, or may have been. Check before sending it again.');
    await this.note(applicationId, round ? 'You started your waiting checks, and QwikApply pressed Submit in your browser' : 'You checked the form and asked QwikApply to press Submit');
    return { ok: true };
  }

  async report(userId: string, applicationId: string, dto: PageResultDto) {
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { status: true } });
    if (!app) throw new NotFoundException('Application not found');
    if (dto.outcome === 'submitted') {
      await this.tasks.reportResult(userId, applicationId, 'submitted', dto.pageUrl);
      return { ok: true };
    }
    if (!SUBMITTABLE_STATUSES.includes(app.status)) return { ok: true };
    if (dto.outcome === 'not_sent') {
      // The form itself said no (a field needs fixing), so nothing went out and the user can send it again.
      await this.prisma.application.updateMany({ where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES } }, data: { submitAttemptedAt: null } });
      await this.note(applicationId, 'The site did not accept the form yet, so nothing was sent');
    } else {
      await this.prisma.application.updateMany({
        where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES }, submitAttemptedAt: { not: null } },
        data: { status: AppStatus.NEEDS_INPUT, lastError: SUBMIT_UNCONFIRMED },
      });
      await this.note(applicationId, 'Submit was pressed but the site showed no confirmation. Check your email or the company’s site.');
    }
    return { ok: true };
  }

  /** A human check showed or went away in the user's browser. Only its timing is kept, to measure how the checks do. */
  async check(userId: string, applicationId: string, dto: PageCheckDto) {
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { id: true } });
    if (!app) throw new NotFoundException('Application not found');
    const details = dto.state === 'shown' ? 'The site showed a human check' : dto.state === 'closed' ? `The human check was done after ${dto.seconds} seconds` : 'The human check was left open';
    await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'CHECK', details, metadata: { via: 'chrome', vendor: dto.vendor, state: dto.state, seconds: dto.seconds }, automated: false } });
    return { ok: true };
  }

  /** The listing we already have for this posting (its apply page has another address), else the address without tracking. */
  private async knownJobUrl(raw: string): Promise<string> {
    const adapter = this.ats.forUrl(raw);
    const ref = adapter?.parseUrl(raw);
    if (adapter && ref?.jobId) {
      const job = await this.prisma.jobListing.findFirst({
        where: { platform: adapter.id, externalId: ref.jobId, company: { atsBoardToken: { equals: ref.boardToken, mode: 'insensitive' } } },
        select: { url: true },
      });
      if (job) return job.url;
    }
    return withoutTracking(raw);
  }

  private async note(applicationId: string, details: string) {
    try {
      await this.prisma.applicationTimeline.create({ data: { applicationId, status: 'NOTE', details, automated: false } });
    } catch (err) {
      this.logger.warn(`timeline write failed: ${(err as Error).message}`);
    }
  }
}
