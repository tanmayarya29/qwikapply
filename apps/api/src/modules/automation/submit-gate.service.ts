import { Injectable } from '@nestjs/common';
import { maySubmitOn } from '../ats/apply-sites';
import { PrismaService } from '../prisma/prisma.service';
import { ParkApp, ParkingService } from './parking.service';

/** Parks after which an earlier approval no longer applies. */
export const STALE_APPROVAL_REASONS = ['submit_rejected', 'fill_failed'];

export interface ApprovalSettings {
  mode: string;
  autoApplyThreshold: number;
  dryRun?: boolean;
}

/**
 * "Requires approval" = review mode, auto_threshold with a score below the threshold (or no score), or a score
 * that AI did not make (rules, similarity, or unknown: a missing source fails closed).
 * Unknown modes and a missing settings row are treated as review (the safest default).
 */
export function requiresApproval(
  settings: ApprovalSettings | null | undefined,
  matchScore: number | null | undefined,
  matchSource: string | null | undefined,
): boolean {
  if (!settings || matchSource !== 'ai') return true;
  switch (settings.mode) {
    case 'full_auto':
      return false;
    case 'auto_threshold':
      return matchScore === null || matchScore === undefined || matchScore < settings.autoApplyThreshold;
    case 'review':
    default:
      return true;
  }
}

/**
 * The one place that decides whether a run may click the final submit button (used by the ServerRunner
 * and by the generic page loop). It never waits: when the answer is "not yet" it parks the run.
 *
 *  - site: always parks (the user finishes in their own browser) unless the page is on the list of sites whose terms were
 *    read and allow it. A site that is not on the list is not allowed, whoever started the run.
 *  - dryRun: always parks (info item, reason `dry_run`), even for user-initiated runs. Nothing is submitted.
 *  - approval: parks with an approval item (reason `awaiting_approval`) unless the run was started by the
 *    user explicitly, or an APPROVED approval item already exists for this application.
 */
@Injectable()
export class SubmitGateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parking: ParkingService,
  ) {}

  async assertMaySubmit(
    app: ParkApp & { userId: string },
    opts: { site: string; userInitiated: boolean; filledCount?: number; preview?: { label: string; value: string; required: boolean }[] },
  ): Promise<void> {
    const userId = app.userId;
    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId } });
    const label = `${app.job.title} at ${app.job.company.name}`;

    if (settings?.dryRun) {
      throw await this.parking.parkInfo(userId, app, 'dry_run', {
        title: `Dry run: ${label} is ready`,
        body: `Dry run is on, so nothing was submitted.${opts.filledCount ? ` ${opts.filledCount} fields were filled.` : ''}`,
        ...(opts.preview ? { payload: { preview: opts.preview } } : {}),
      });
    }
    if (!maySubmitOn(opts.site)) throw await this.parking.parkSiteNotAllowed(userId, app);
    if (!opts.userInitiated && requiresApproval(settings, app.matchScore, app.matchSource)) {
      if (!(await this.hasApprovedApproval(userId, app.id))) throw await this.parking.parkApproval(userId, app, opts.preview);
    }
  }

  /**
   * An approval only counts if it was resolved AFTER the most recent park of this application as
   * submit_rejected or fill_failed: those parks mean the approved attempt went wrong, so the old "yes" no
   * longer covers the next one. Signal: the park's Inbox info item (payload.reason, createdAt) vs the approval's
   * resolvedAt. Both are written by ParkingService in the same run step, so they are reliable and ordered.
   */
  private async hasApprovedApproval(userId: string, applicationId: string): Promise<boolean> {
    const item = await this.prisma.inboxItem.findFirst({
      where: { userId, applicationId, kind: 'approval', status: 'answered' },
      orderBy: { resolvedAt: 'desc' },
    });
    if (!item || (item.response as { approved?: unknown } | null)?.approved !== true) return false;

    const parks = await this.prisma.inboxItem.findMany({
      where: { userId, applicationId, kind: 'info' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { createdAt: true, payload: true },
    });
    const lastBadPark = parks.find((p) => STALE_APPROVAL_REASONS.includes((p.payload as { reason?: string } | null)?.reason ?? ''));
    if (!lastBadPark) return true;
    return !!item.resolvedAt && item.resolvedAt.getTime() > lastBadPark.createdAt.getTime();
  }
}
