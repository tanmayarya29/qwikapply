import { Controller, Post, Body, Get } from '@nestjs/common';
import { RateLimiterService } from '../browser/rate-limiter.service';
import { ApplicationsService } from '../applications/applications.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplyDto, CooldownDto, UpdateRateLimitsDto } from './dto/automation.dto';

@Controller('automation')
export class AutomationController {
  constructor(
    private readonly rateLimiter: RateLimiterService,
    private readonly applications: ApplicationsService,
  ) {}

  /**
   * Trigger a job application. Goes through the single idempotent enqueue entry point.
   */
  @Post('apply')
  async apply(@CurrentUser('sub') userId: string, @Body() body: ApplyDto) {
    const { jobId, platform } = await this.applications.enqueueApply(body.applicationId, userId, { userInitiated: true });
    return {
      message: 'Application queued',
      jobId,
      platform,
    };
  }

  /**
   * Get rate limit statuses for all platforms.
   */
  @Get('rate-limits')
  async getRateLimits(@CurrentUser('sub') userId: string) {
    return this.rateLimiter.getAllStatuses(userId);
  }

  /**
   * Update rate limits for a platform.
   */
  @Post('rate-limits')
  async updateRateLimits(
    @CurrentUser('sub') userId: string,
    @Body() body: UpdateRateLimitsDto,
  ) {
    await this.rateLimiter.setLimits(userId, body.siteId, {
      maxAppsPerDay: body.maxAppsPerDay,
      cooldownMinutes: body.cooldownMinutes,
    });
    return { success: true };
  }

  /**
   * Trigger a cooldown on a platform.
   */
  @Post('cooldown')
  async triggerCooldown(
    @CurrentUser('sub') userId: string,
    @Body() body: CooldownDto,
  ) {
    await this.rateLimiter.triggerCooldown(userId, body.siteId, body.durationMinutes);
    return { cooldownTriggered: true, siteId: body.siteId };
  }
}
