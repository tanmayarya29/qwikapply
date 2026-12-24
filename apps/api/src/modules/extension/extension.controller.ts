import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ExtensionDeviceDto, LinkCodeDto, OkDto, ScanCountsDto, ScanPlanDto } from './dto/extension-response.dto';
import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AnswersRequestDto, AutoApplyDto, CreateDeviceDto, SaveJobDto, ScanResultsDto, TaskResultDto } from './dto/extension.dto';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionScanService } from './extension-scan.service';
import { ExtensionTasksService } from './extension-tasks.service';

@Controller('extension')
export class ExtensionController {
  constructor(
    private readonly devices: ExtensionDevicesService,
    private readonly tasks: ExtensionTasksService,
    private readonly scans: ExtensionScanService,
  ) {}

  // ---- web app (JWT user) ----
  @Post('link-code')
  @ApiCreatedResponse({ type: LinkCodeDto })
  linkCode(@CurrentUser('sub') userId: string) {
    return this.devices.createLinkCode(userId);
  }

  @Get('devices')
  @ApiOkResponse({ type: ExtensionDeviceDto, isArray: true })
  listDevices(@CurrentUser('sub') userId: string) {
    return this.devices.list(userId);
  }

  @Delete('devices/:id')
  @ApiOkResponse({ type: OkDto })
  revoke(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.devices.revoke(userId, id);
  }

  // ---- extension, unauthenticated: redeem a link code ----
  @Public()
  @Post('devices')
  redeem(@Body() dto: CreateDeviceDto) {
    return this.devices.redeemCode(dto.code, dto.name, dto.consent);
  }

  // ---- extension (device token) ----
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('tasks')
  listTasks(@CurrentUser('sub') userId: string, @Req() req: any) {
    return this.tasks.listTasks(userId, req.extensionDevice?.id);
  }

  /** Opt this browser in/out of hands-off auto-apply. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('auto-apply')
  autoApply(@CurrentUser('sub') userId: string, @Req() req: any, @Body() dto: AutoApplyDto) {
    return this.devices.setAutoApply(userId, req.extensionDevice.id, dto.enabled);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('answers')
  answers(@CurrentUser('sub') userId: string, @Body() dto: AnswersRequestDto) {
    return this.tasks.answers(userId, dto.url, dto.fields);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('tasks/:applicationId/result')
  result(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: TaskResultDto) {
    return this.tasks.reportResult(userId, applicationId, dto.outcome, dto.pageUrl, {
      reason: dto.reason,
      questions: dto.questions,
      externalUrl: dto.externalUrl,
    });
  }

  /** Call immediately BEFORE clicking the final Submit; refused when policy forbids it or it was already called. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('tasks/:applicationId/submit-attempt')
  submitAttempt(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Req() req: any) {
    return this.tasks.markSubmitAttempt(userId, applicationId, req.extensionDevice?.id);
  }

  /** The resume file (tailored PDF when there is one) to attach in the browser. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('tasks/:applicationId/resume')
  async resume(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string) {
    const f = await this.tasks.getResumeFile(userId, applicationId);
    if (!f.buffer.length) throw new NotFoundException('No resume file is available');
    return new StreamableFile(f.buffer, { type: f.contentType, disposition: `attachment; filename="${f.fileName}"` });
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('save-job')
  saveJob(@CurrentUser('sub') userId: string, @Body() dto: SaveJobDto) {
    return this.tasks.saveJob(userId, dto);
  }

  /** The LinkedIn searches this browser should run, with limits and whether scanning is allowed right now. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('scan-plan')
  @ApiOkResponse({ type: ScanPlanDto })
  scanPlan(@CurrentUser('sub') userId: string, @Req() req: any, @Query('peek') peek?: string) {
    // ?peek=1 reads the plan without moving the rotation cursor (used to show limits).
    return this.scans.plan(userId, req.extensionDevice?.id, { advance: !(peek === '1' || peek === 'true') });
  }

  /** Job cards the browser found on one LinkedIn search page set. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('scan-results')
  @ApiCreatedResponse({ type: ScanCountsDto })
  scanResults(@CurrentUser('sub') userId: string, @Req() req: any, @Body() dto: ScanResultsDto) {
    return this.scans.saveResults(userId, req.extensionDevice?.id, dto);
  }
}
