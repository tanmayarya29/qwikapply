import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { FollowUpDraftDto, InsightsDto, InterviewPrepDto } from './dto/insights-response.dto';
import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { InsightsService } from './insights.service';

const isRefresh = (v?: string) => v === '1' || v === 'true';

@Controller()
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('insights')
  @ApiOkResponse({ type: InsightsDto })
  overview(@CurrentUser('sub') userId: string) {
    return this.insights.getInsights(userId);
  }

  @Post('applications/:id/interview-prep')
  @ApiCreatedResponse({ type: InterviewPrepDto })
  generatePrep(@CurrentUser('sub') userId: string, @Param('id') id: string, @Query('refresh') refresh?: string) {
    return this.insights.generatePrep(userId, id, isRefresh(refresh));
  }

  @Get('applications/:id/interview-prep')
  @ApiOkResponse({ type: InterviewPrepDto })
  getPrep(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.insights.getPrep(userId, id);
  }

  @Post('applications/:id/follow-up')
  @ApiCreatedResponse({ type: FollowUpDraftDto })
  generateFollowUp(@CurrentUser('sub') userId: string, @Param('id') id: string, @Query('refresh') refresh?: string) {
    return this.insights.generateFollowUp(userId, id, isRefresh(refresh));
  }

  @Get('applications/:id/follow-up')
  @ApiOkResponse({ type: FollowUpDraftDto })
  getFollowUp(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.insights.getFollowUp(userId, id);
  }
}
