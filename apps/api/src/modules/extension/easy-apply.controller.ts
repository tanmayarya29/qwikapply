import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { EasyApplyStatusDto, EasyApplySwitchDto, LinkedInDiscoverDto, ReachStatusDto } from './dto/extension-response.dto';
import { EasyApplySettingDto, FeatureSwitchDto } from './dto/extension.dto';
import { EasyApplyService } from './easy-apply.service';
import { LinkedInDiscoverService } from './linkedin-discover.service';
import { LinkedInReachService } from './linkedin-reach.service';

@Controller()
export class EasyApplyController {
  constructor(
    private readonly easyApply: EasyApplyService,
    private readonly linkedin: LinkedInDiscoverService,
    private readonly reach: LinkedInReachService,
  ) {}

  /** LinkedIn jobs from the user's alert emails, best first, and a ready-made LinkedIn search. */
  @Get('linkedin/discover')
  @ApiOkResponse({ type: LinkedInDiscoverDto })
  discover(@CurrentUser('sub') userId: string) {
    return this.linkedin.discover(userId);
  }

  @Get('easy-apply')
  @ApiOkResponse({ type: EasyApplyStatusDto })
  status(@CurrentUser('sub') userId: string) {
    return this.easyApply.status(userId);
  }

  /** Turning it on needs acceptRisk: true. */
  @Put('easy-apply')
  @ApiOkResponse({ type: EasyApplyStatusDto })
  set(@CurrentUser('sub') userId: string, @Body() dto: EasyApplySettingDto) {
    return this.easyApply.setEnabled(userId, dto.enabled, dto.acceptRisk);
  }

  /** The extension opens jobs and presses Submit by itself. Turning it on needs acceptRisk: true. */
  @Put('easy-apply/auto')
  @ApiOkResponse({ type: EasyApplyStatusDto })
  setAuto(@CurrentUser('sub') userId: string, @Body() dto: EasyApplySettingDto) {
    return this.easyApply.setAuto(userId, dto.enabled, dto.acceptRisk);
  }

  @Get('linkedin/reach')
  @ApiOkResponse({ type: ReachStatusDto })
  reachStatus(@CurrentUser('sub') userId: string) {
    return this.reach.status(userId);
  }

  /** The extension sends connection requests and referral messages by itself. Turning it on needs acceptRisk: true. */
  @Put('linkedin/reach')
  @ApiOkResponse({ type: ReachStatusDto })
  setReach(@CurrentUser('sub') userId: string, @Body() dto: EasyApplySettingDto) {
    return this.reach.setEnabled(userId, dto.enabled, dto.acceptRisk);
  }

  @Roles('admin')
  @Get('admin/easy-apply')
  @ApiOkResponse({ type: EasyApplySwitchDto })
  getSwitch() {
    return this.easyApply.getSwitch();
  }

  /** Stops or restarts Easy Apply for every user at once. */
  @Roles('admin')
  @Put('admin/easy-apply')
  @ApiOkResponse({ type: EasyApplySwitchDto })
  setSwitch(@CurrentUser('sub') adminId: string, @Body() dto: FeatureSwitchDto) {
    return this.easyApply.setSwitch(adminId, dto.enabled);
  }
}
