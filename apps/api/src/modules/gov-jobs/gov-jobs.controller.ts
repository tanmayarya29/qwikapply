import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AddGovJobDto, CheckLinkDto, GovJobDto, GovJobsDto, GovStatusDto, LinkCheckDto } from './dto/gov-job.dto';
import { GovJobsService } from './gov-jobs.service';

@Controller('gov-jobs')
export class GovJobsController {
  constructor(private readonly jobs: GovJobsService) {}

  /** Open government jobs, the user's saved ones, and the official recruiters' sites. */
  @Get()
  @ApiOkResponse({ type: GovJobsDto })
  list(@CurrentUser('sub') userId: string) {
    return this.jobs.list(userId);
  }

  /** Whether a notice's address is an official one. The page itself is never opened. */
  @Post('check-link')
  @HttpCode(200)
  @ApiOkResponse({ type: LinkCheckDto })
  checkLink(@Body() dto: CheckLinkDto) {
    return this.jobs.checkLink(dto.url);
  }

  @Post()
  @ApiCreatedResponse({ type: GovJobDto })
  add(@CurrentUser('sub') userId: string, @Body() dto: AddGovJobDto) {
    return this.jobs.add(userId, dto);
  }

  @Put(':id/status')
  @HttpCode(204)
  @ApiNoContentResponse()
  setStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: GovStatusDto) {
    return this.jobs.setStatus(userId, id, dto.status);
  }
}
