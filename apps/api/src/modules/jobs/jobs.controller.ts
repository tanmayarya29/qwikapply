import { ApiAcceptedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApplyManyDto, ApplyQueuedDto, FeedPageDto, JobFreshnessDto, JobSourceSummaryDto, SkipResultDto } from './dto/jobs-response.dto';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplyBodyDto, ApplyManyBodyDto, FeedQueryDto } from './dto/jobs.dto';
import { JobsService } from './jobs.service';

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get('search')
  async searchJobs(@Query('q') q: string) {
    return this.jobsService.searchJobs(q);
  }

  /** Matched (or skipped) jobs for the current user with honest scores, best first. */
  @Get('feed')
  @ApiOkResponse({ type: FeedPageDto })
  feed(@CurrentUser('sub') userId: string, @Query() query: FeedQueryDto) {
    return this.jobsService.feed(userId, query);
  }

  @Get('freshness')
  @ApiOkResponse({ type: JobFreshnessDto })
  freshness(@CurrentUser('sub') userId: string) {
    return this.jobsService.freshness(userId);
  }

  /** Live breakdown of indexed jobs by source/platform (ATS boards, public feeds, extension, connectors). */
  @Get('sources')
  @ApiOkResponse({ type: [JobSourceSummaryDto] })
  sources() {
    return this.jobsService.sources();
  }

  @Post(':applicationId/skip')
  @HttpCode(200)
  @ApiOkResponse({ type: SkipResultDto })
  skip(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string) {
    return this.jobsService.skip(userId, applicationId);
  }

  /** Apply to several jobs. Those that break the user's visa or one-per-company rule are left out and listed. */
  @Post('apply')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: ApplyManyDto })
  applyMany(@CurrentUser('sub') userId: string, @Body() body: ApplyManyBodyDto) {
    return this.jobsService.applyMany(userId, body.applicationIds, body.anyway);
  }

  @Post(':applicationId/apply')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: ApplyQueuedDto })
  apply(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() body: ApplyBodyDto) {
    return this.jobsService.apply(userId, applicationId, body?.anyway);
  }
}
