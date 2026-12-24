import { ApiAcceptedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApplyQueuedDto, FeedPageDto, JobFreshnessDto, SkipResultDto } from './dto/jobs-response.dto';
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { FeedQueryDto } from './dto/jobs.dto';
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

  @Post(':applicationId/skip')
  @HttpCode(200)
  @ApiOkResponse({ type: SkipResultDto })
  skip(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string) {
    return this.jobsService.skip(userId, applicationId);
  }

  @Post(':applicationId/apply')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: ApplyQueuedDto })
  apply(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string) {
    return this.jobsService.apply(userId, applicationId);
  }
}
