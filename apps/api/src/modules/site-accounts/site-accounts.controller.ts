import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import {
  SiteAccountsSettingDto, SiteAccountsStatusDto, SiteAccountsSwitchDto, SiteAccountsSwitchSettingDto, SiteCheckDto, SiteCheckResultDto, SiteCodeDto, SiteCodeResultDto, SiteEventDto,
} from './site-accounts.dto';
import { SiteAccountsService } from './site-accounts.service';

@Controller()
export class SiteAccountsController {
  constructor(private readonly sites: SiteAccountsService) {}

  @Get('site-accounts')
  @ApiOkResponse({ type: SiteAccountsStatusDto })
  status(@CurrentUser('sub') userId: string) {
    return this.sites.status(userId);
  }

  @Put('site-accounts')
  @ApiOkResponse({ type: SiteAccountsStatusDto })
  set(@CurrentUser('sub') userId: string, @Body() dto: SiteAccountsSettingDto) {
    return this.sites.set(userId, dto);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-accounts/check')
  @ApiCreatedResponse({ type: SiteCheckResultDto })
  check(@CurrentUser('sub') userId: string, @Body() dto: SiteCheckDto) {
    return this.sites.check(userId, dto.url);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-accounts/code')
  @ApiCreatedResponse({ type: SiteCodeResultDto })
  code(@CurrentUser('sub') userId: string, @Body() dto: SiteCodeDto) {
    return this.sites.code(userId, dto.url, dto.since);
  }

  @Public()
  @UseGuards(ExtensionDeviceGuard)
  @Post('extension/site-accounts/event')
  event(@CurrentUser('sub') userId: string, @Body() dto: SiteEventDto) {
    return this.sites.log(userId, dto);
  }

  @Roles('admin')
  @Get('admin/site-accounts')
  @ApiOkResponse({ type: SiteAccountsSwitchDto })
  getSwitch() {
    return this.sites.getSwitch();
  }

  /** Stops or restarts it for every user at once, on every site or on one. */
  @Roles('admin')
  @Put('admin/site-accounts')
  @ApiOkResponse({ type: SiteAccountsSwitchDto })
  setSwitch(@CurrentUser('sub') adminId: string, @Body() dto: SiteAccountsSwitchSettingDto) {
    return this.sites.setSwitch(adminId, dto.enabled, dto.host);
  }
}
