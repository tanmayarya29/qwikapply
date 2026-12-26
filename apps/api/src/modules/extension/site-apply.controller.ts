import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { EasyApplyStartedDto, OkDto } from './dto/extension-response.dto';
import { SiteApplyFactsDto, SiteApplyResultDto, SiteApplySettingDto, SiteApplyStartDto, SiteApplyStatusDto, SiteHoldDto, SiteSignInDto } from './dto/site-apply.dto';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { SiteApplyService, toSite } from './site-apply.service';

/** Applying on Instahyre, Naukri and Foundit in the user's own browser. */
@Controller()
export class SiteApplyController {
  constructor(private readonly sites: SiteApplyService) {}

  // ---- web app (JWT user) ----
  @Get('site-apply')
  @ApiOkResponse({ type: SiteApplyStatusDto, isArray: true })
  status(@CurrentUser('sub') userId: string) {
    return this.sites.status(userId);
  }

  /** Turning it on needs acceptRisk: true. */
  @Put('site-apply/:site')
  @ApiOkResponse({ type: SiteApplyStatusDto, isArray: true })
  set(@CurrentUser('sub') userId: string, @Param('site') site: string, @Body() dto: SiteApplySettingDto) {
    return this.sites.setEnabled(userId, toSite(site), dto.enabled, dto.acceptRisk);
  }

  // ---- extension (device token) ----
  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Get('extension/site-apply')
  @ApiOkResponse({ type: SiteApplyFactsDto })
  facts(@CurrentUser('sub') userId: string) {
    return this.sites.facts(userId);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Put('extension/site-apply/:site/signed-in')
  @ApiOkResponse({ type: OkDto })
  signedIn(@CurrentUser('sub') userId: string, @Param('site') site: string, @Body() dto: SiteSignInDto) {
    return this.sites.setSignedIn(userId, toSite(site), dto.signedIn);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-apply/:site/start')
  @ApiCreatedResponse({ type: EasyApplyStartedDto })
  start(@CurrentUser('sub') userId: string, @Param('site') site: string, @Body() dto: SiteApplyStartDto) {
    return this.sites.start(userId, toSite(site), dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-apply/:site/hold')
  @ApiCreatedResponse({ type: OkDto })
  hold(@CurrentUser('sub') userId: string, @Param('site') site: string, @Body() dto: SiteHoldDto) {
    return this.sites.hold(userId, toSite(site), dto.reason);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-apply/:site/:applicationId/submit')
  @ApiCreatedResponse({ type: OkDto })
  submit(@CurrentUser('sub') userId: string, @Param('site') site: string, @Param('applicationId') applicationId: string) {
    return this.sites.claimSubmit(userId, toSite(site), applicationId);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-apply/:site/:applicationId/result')
  @ApiCreatedResponse({ type: OkDto })
  result(@CurrentUser('sub') userId: string, @Param('site') site: string, @Param('applicationId') applicationId: string, @Body() dto: SiteApplyResultDto) {
    return this.sites.report(userId, toSite(site), applicationId, dto);
  }
}
