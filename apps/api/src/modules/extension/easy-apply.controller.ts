import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { EasyApplyStatusDto, EasyApplySwitchDto } from './dto/extension-response.dto';
import { EasyApplySettingDto, FeatureSwitchDto } from './dto/extension.dto';
import { EasyApplyService } from './easy-apply.service';

@Controller()
export class EasyApplyController {
  constructor(private readonly easyApply: EasyApplyService) {}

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
