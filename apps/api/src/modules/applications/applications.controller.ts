import { ApiOkResponse } from '@nestjs/swagger';
import { ApplicationDto, ApplicationScreenshotDto, TailorResultDto, ApplicationStatsDto, TimelineEntryDto } from './dto/application-response.dto';
import { Controller, Get, Patch, Post, Body, Param, Query, Delete, HttpCode } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplicationsService } from './applications.service';
import { ArchiveApplicationsDto, BulkDeleteApplicationsDto, UpdateApplicationStatusDto } from './dto/application.dto';

@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get('stats')
  @ApiOkResponse({ type: ApplicationStatsDto })
  async getStats(@CurrentUser('sub') userId: string) {
    return this.applicationsService.getStats(userId);
  }

  @Get('analytics')
  async getAnalytics(@CurrentUser('sub') userId: string) {
    return this.applicationsService.getAnalytics(userId);
  }

  @Get('activity')
  async getActivity(@CurrentUser('sub') userId: string, @Query('limit') limit = 10) {
    return this.applicationsService.getRecentActivity(userId, Number(limit));
  }

  @Get()
  @ApiOkResponse({ type: ApplicationDto, isArray: true })
  async getApplications(@CurrentUser('sub') userId: string, @Query('status') status?: string) {
    return this.applicationsService.getApplications(userId, status);
  }

  @Get(':id')
  @ApiOkResponse({ type: ApplicationDto })
  async getApplication(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.applicationsService.getApplication(userId, id);
  }

  @Patch(':id/status')
  @ApiOkResponse({ type: ApplicationDto })
  async updateStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: UpdateApplicationStatusDto) {
    return this.applicationsService.updateStatus(userId, id, body.status);
  }

  @Get(':id/timeline')
  @ApiOkResponse({ type: TimelineEntryDto, isArray: true })
  async getTimeline(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.applicationsService.getTimeline(userId, id);
  }

  @Get(':id/screenshots')
  @ApiOkResponse({ type: ApplicationScreenshotDto, isArray: true })
  async getScreenshots(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.applicationsService.getScreenshots(userId, id);
  }

  @Post(':id/tailor')
  @ApiOkResponse({ type: TailorResultDto })
  async tailorApplication(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.applicationsService.tailorApplication(userId, id);
  }

  /** Remove (archived: true) or restore (archived: false) applications; used for undo and bulk remove. */
  @Post('archive')
  @HttpCode(200)
  async archive(@CurrentUser('sub') userId: string, @Body() body: ArchiveApplicationsDto) {
    return this.applicationsService.setArchived(userId, body.ids, body.archived);
  }

  @Post('bulk-delete')
  async bulkDeleteApplications(@CurrentUser('sub') userId: string, @Body() body: BulkDeleteApplicationsDto) {
    return this.applicationsService.bulkDeleteApplications(userId, body.ids);
  }

  @Delete(':id')
  async deleteApplication(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.applicationsService.deleteApplication(userId, id);
  }
}
