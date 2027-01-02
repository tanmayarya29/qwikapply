import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { AnalyzePageResponseDto, EasyApplyStartedDto, EasyApplyStatusDto, ExtensionDeviceDto, LinkCodeDto, LinkedInDiscoverDto, LinkedInJobFactsDto, LinkedInKeptDto, OkDto, PageStartedDto, ReachClaimedDto, ReachNextDto, SavedAnswersDto } from './dto/extension-response.dto';
import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AnalyzePageDto, AnswersRequestDto, CreateDeviceDto, EasyApplyResultDto, EasyApplyStartDto, EasyApplyStatusQueryDto, LinkedInCompanyApplyDto, LinkedInHoldDto, LinkedInRunDto, LinkedInJobDto, LinkedInKeepDto, LinkedInStateDto, PageCheckDto, PageResultDto, PageStartDto, PageSubmitDto, ReachClaimDto, ReachNoneDto, ReachResultDto, SaveAnswersDto, SaveJobDto, TaskResultDto } from './dto/extension.dto';
import { PageAnalyzerAgent } from '../agents/specialized/page-analyzer.agent';
import { DueSitesDto } from '../profile/dto/profile-response.dto';
import { ReadSiteProfileDto } from '../profile/dto/profile.dto';
import { SiteProfileService } from '../profile/site-profile.service';
import { EasyApplyService } from './easy-apply.service';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionTasksService } from './extension-tasks.service';
import { LinkedInCompanyApplyService } from './linkedin-company-apply.service';
import { LinkedInDiscoverService } from './linkedin-discover.service';
import { LinkedInReachService } from './linkedin-reach.service';
import { PageApplyService } from './page-apply.service';

@Controller('extension')
export class ExtensionController {
  constructor(
    private readonly devices: ExtensionDevicesService,
    private readonly tasks: ExtensionTasksService,
    private readonly easyApply: EasyApplyService,
    private readonly page: PageApplyService,
    private readonly linkedin: LinkedInDiscoverService,
    private readonly companyApply: LinkedInCompanyApplyService,
    private readonly reach: LinkedInReachService,
    private readonly siteProfiles: SiteProfileService,
    private readonly pageAnalyzer: PageAnalyzerAgent,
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
  listTasks(@CurrentUser('sub') userId: string) {
    return this.tasks.listTasks(userId);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('analyze')
  @ApiCreatedResponse({ type: AnalyzePageResponseDto })
  analyzePage(@CurrentUser('sub') userId: string, @Body() dto: AnalyzePageDto) {
    return this.pageAnalyzer.analyzeSnapshot(dto, userId);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('answers')
  answers(@CurrentUser('sub') userId: string, @Body() dto: AnswersRequestDto) {
    return this.tasks.answers(userId, dto.url, dto.fields, { applicationId: dto.applicationId, round: dto.round });
  }

  /** The user asked to keep what they typed. Visa, legal and personal answers are dropped here too. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('answers/save')
  @ApiCreatedResponse({ type: SavedAnswersDto })
  saveAnswers(@CurrentUser('sub') userId: string, @Body() dto: SaveAnswersDto) {
    return this.tasks.saveAnswers(userId, dto.answers);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('tasks/:applicationId/result')
  result(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: TaskResultDto) {
    return this.tasks.reportResult(userId, applicationId, dto.outcome, dto.pageUrl);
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

  /** The user asked for the form on the page they have open to be filled. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('page/start')
  @ApiCreatedResponse({ type: PageStartedDto })
  pageStart(@CurrentUser('sub') userId: string, @Body() dto: PageStartDto) {
    return this.page.start(userId, dto);
  }

  /** The user checked the form and pressed "Submit for me". Allowed once, and only on listed sites. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('page/:applicationId/submit')
  @ApiCreatedResponse({ type: OkDto })
  pageSubmit(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: PageSubmitDto) {
    return this.page.claimSubmit(userId, applicationId, dto.url, dto.round);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('page/:applicationId/check')
  @ApiCreatedResponse({ type: OkDto })
  pageCheck(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: PageCheckDto) {
    return this.page.check(userId, applicationId, dto);
  }

  @Post('page/:applicationId/result')
  @ApiCreatedResponse({ type: OkDto })
  pageResult(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: PageResultDto) {
    return this.page.report(userId, applicationId, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Put('linkedin')
  @ApiOkResponse({ type: OkDto })
  setLinkedIn(@CurrentUser('sub') userId: string, @Req() req: { extensionDevice: { id: string } }, @Body() dto: LinkedInStateDto) {
    return this.devices.setLinkedIn(userId, req.extensionDevice.id, dto.state);
  }

  /** Job sites whose profile page the extension should read for the user now. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('site-profile')
  @ApiOkResponse({ type: DueSitesDto })
  dueProfiles(@CurrentUser('sub') userId: string, @Query('away') away?: string) {
    return this.siteProfiles.due(userId, new Date(), away === 'true');
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Put('site-profile')
  @ApiOkResponse({ type: OkDto })
  saveProfile(@CurrentUser('sub') userId: string, @Body() dto: ReadSiteProfileDto) {
    return this.siteProfiles.save(userId, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('linkedin/discover')
  @ApiOkResponse({ type: LinkedInDiscoverDto })
  linkedInDiscover(@CurrentUser('sub') userId: string) {
    return this.linkedin.discover(userId);
  }

  /** What the browser needs to compare the job the user has open with their resume and visa rule. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/job')
  @ApiCreatedResponse({ type: LinkedInJobFactsDto })
  linkedInJob(@CurrentUser('sub') userId: string, @Body() dto: LinkedInJobDto) {
    return this.linkedin.jobFacts(userId, dto);
  }

  /** The user pressed "Apply for me" on a LinkedIn job that takes applications on the company's own job board. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/company-apply')
  @ApiCreatedResponse({ type: EasyApplyStartedDto })
  linkedInCompanyApply(@CurrentUser('sub') userId: string, @Body() dto: LinkedInCompanyApplyDto) {
    return this.companyApply.apply(userId, dto);
  }

  /** The extension came to a job that fits by itself, and its form is on a site where the user presses Submit. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/keep')
  @ApiCreatedResponse({ type: LinkedInKeptDto })
  linkedInKeep(@CurrentUser('sub') userId: string, @Body() dto: LinkedInKeepDto) {
    return this.companyApply.keep(userId, dto);
  }

  /** Whether Easy Apply can start now, and the user's own rules for which jobs qualify. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('easy-apply')
  @ApiOkResponse({ type: EasyApplyStatusDto })
  easyApplyStatus(@CurrentUser('sub') userId: string, @Query() q: EasyApplyStatusQueryDto) {
    return this.easyApply.status(userId, new Date(), q.url);
  }

  /** The user asked for the form of the job they have open to be filled. Refused when a limit or a switch says so. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('easy-apply/start')
  @ApiCreatedResponse({ type: EasyApplyStartedDto })
  easyApplyStart(@CurrentUser('sub') userId: string, @Body() dto: EasyApplyStartDto) {
    return this.easyApply.start(userId, dto);
  }

  /** The extension is about to press Submit for a user who allowed that. Given once for each application. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('easy-apply/:applicationId/submit')
  @ApiCreatedResponse({ type: OkDto })
  easyApplySubmit(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string) {
    return this.easyApply.claimSubmit(userId, applicationId);
  }

  /** The next person to look for on LinkedIn, for a user who allowed sending there. null: nothing now. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('linkedin/reach')
  @ApiOkResponse({ type: ReachNextDto })
  async reachNext(@CurrentUser('sub') userId: string) {
    return { task: await this.reach.next(userId) };
  }

  /** Asked right before writing to someone. Given once per person. */
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/reach/claim')
  @ApiCreatedResponse({ type: ReachClaimedDto })
  reachClaim(@CurrentUser('sub') userId: string, @Body() dto: ReachClaimDto) {
    return this.reach.claim(userId, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/reach/none')
  @ApiCreatedResponse({ type: OkDto })
  reachNone(@CurrentUser('sub') userId: string, @Body() dto: ReachNoneDto) {
    return this.reach.none(userId, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/reach/:id/result')
  @ApiCreatedResponse({ type: OkDto })
  reachResult(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: ReachResultDto) {
    return this.reach.report(userId, id, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/run')
  @ApiCreatedResponse({ type: OkDto })
  async linkedInRun(@CurrentUser('sub') userId: string, @Body() dto: LinkedInRunDto) {
    await this.easyApply.lastRun(userId, dto);
    return { ok: true };
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('linkedin/hold')
  @ApiCreatedResponse({ type: OkDto })
  async linkedInHold(@CurrentUser('sub') userId: string, @Body() dto: LinkedInHoldDto) {
    await this.easyApply.hold(userId, dto.reason);
    return { ok: true };
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('easy-apply/:applicationId/result')
  @ApiCreatedResponse({ type: OkDto })
  easyApplyResult(@CurrentUser('sub') userId: string, @Param('applicationId') applicationId: string, @Body() dto: EasyApplyResultDto) {
    return this.easyApply.report(userId, applicationId, dto);
  }
}
