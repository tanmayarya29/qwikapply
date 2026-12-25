import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AtsRegistry } from '../ats/ats.registry';
import { maySubmitOn } from '../ats/apply-sites';
import { DiscoveryService } from '../discovery/discovery.service';
import { canonicalJobUrl } from '../job-leads/alert-email';
import { takePosting } from '../job-sites/take-posting';
import { JobsService } from '../jobs/jobs.service';
import { PrismaService } from '../prisma/prisma.service';
import type { LinkedInCompanyApplyDto } from './dto/extension.dto';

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
  ) {}

  /** Whether the address behind LinkedIn's Apply button is a posting the app can apply to by itself. */
  canApply(applyUrl?: string): boolean {
    return !!applyUrl && maySubmitOn(applyUrl) && !!this.ats.forUrl(applyUrl)?.parseUrl(applyUrl)?.jobId;
  }

  async apply(userId: string, dto: LinkedInCompanyApplyDto, now = new Date()): Promise<{ applicationId: string }> {
    if (canonicalJobUrl(dto.url)?.source !== 'linkedin') throw new BadRequestException('Open a LinkedIn job page first');
    if (!this.canApply(dto.applyUrl)) throw new BadRequestException('We can’t apply on this company’s site. Open the form there instead.');
    const posting = await this.discovery.addPosting(dto.applyUrl, dto.company ?? '', now);
    if (!posting) throw new NotFoundException('The company has closed this job on its own site.');
    const taken = await takePosting(this.prisma, userId, posting.id, 'From a LinkedIn job you opened', now);
    // The visa, one-per-company and same-role rules apply here too, and refuse with a reason.
    await this.jobs.apply(userId, taken.applicationId);
    return taken;
  }
}
