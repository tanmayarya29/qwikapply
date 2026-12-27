import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import { AddGovJobDto, CheckLinkDto, GovApplyPlanDto, GovJobDto, GovJobsDto, GovPlanRequestDto, GovQueueDto, GovStatusDto, LinkCheckDto } from './dto/gov-job.dto';
import { GovApplyPlanService } from './gov-apply-plan.service';
import { GovJobsService } from './gov-jobs.service';

@Controller('gov-jobs')
export class GovJobsController {
  constructor(
    private readonly jobs: GovJobsService,
    private readonly planner: GovApplyPlanService,
  ) {}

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

  /** A UPSC advertisement the user downloaded: its posts, dates, fees and age limits are saved for them. */
  @Post('notice')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024, files: 1 } }))
  @ApiCreatedResponse({ type: GovJobDto, isArray: true })
  addNotice(@CurrentUser('sub') userId: string, @UploadedFile() file?: Express.Multer.File) {
    return this.jobs.addNotice(userId, file?.buffer);
  }

  @Put(':id/status')
  @HttpCode(204)
  @ApiNoContentResponse()
  setStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: GovStatusDto) {
    return this.jobs.setStatus(userId, id, dto.status);
  }

  /** Dynamic ReAct + HITL plan over anonymized field metadata (never sends saved values or files to AI). */
  @Post('plan')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovApplyPlanDto })
  plan(@CurrentUser('sub') userId: string, @Body() dto: GovPlanRequestDto) {
    return this.planner.plan(userId, dto);
  }
}

/** Extension endpoints for dynamic ReAct + HITL planning and queued auto-apply on official forms. */
@Public()
@UseGuards(ExtensionDeviceGuard)
@Controller('extension/gov')
export class GovPlanExtensionController {
  constructor(
    private readonly planner: GovApplyPlanService,
    private readonly jobs: GovJobsService,
  ) {}

  @Get('queue')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovQueueDto })
  queue(@CurrentUser('sub') userId: string) {
    return this.jobs.queue(userId);
  }

  @Put('jobs/:id/status')
  @HttpCode(204)
  @ApiNoContentResponse()
  setStatus(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: GovStatusDto) {
    return this.jobs.setStatus(userId, id, dto.status);
  }

  @Post('plan')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovApplyPlanDto })
  plan(@CurrentUser('sub') userId: string, @Body() dto: GovPlanRequestDto) {
    return this.planner.plan(userId, dto);
  }
}
