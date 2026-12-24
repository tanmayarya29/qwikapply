import { ApiOkResponse } from '@nestjs/swagger';
import { AiStatusDto, AutopilotSettingsDto, AutopilotSettingsWithLimitsDto } from './dto/autopilot-response.dto';
import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AutopilotService } from './autopilot.service';
import { UpdateAutopilotDto } from './dto/autopilot.dto';

@Controller('autopilot')
export class AutopilotController {
  constructor(private readonly autopilot: AutopilotService) {}

  @Get()
  @ApiOkResponse({ type: AutopilotSettingsWithLimitsDto })
  get(@CurrentUser('sub') userId: string) {
    return this.autopilot.getWithLimits(userId);
  }

  /** Whether AI can score jobs now. Autopilot applies by itself only to jobs AI has scored. */
  @Get('ai-status')
  @ApiOkResponse({ type: AiStatusDto })
  aiStatus(@CurrentUser('sub') userId: string) {
    return this.autopilot.aiStatus(userId);
  }

  @Put()
  @ApiOkResponse({ type: AutopilotSettingsWithLimitsDto })
  update(@CurrentUser('sub') userId: string, @Body() dto: UpdateAutopilotDto) {
    return this.autopilot.update(userId, dto);
  }

  @Post('pause')
  @HttpCode(200)
  @ApiOkResponse({ type: AutopilotSettingsDto })
  pause(@CurrentUser('sub') userId: string) {
    return this.autopilot.pause(userId);
  }

  @Post('resume')
  @HttpCode(200)
  @ApiOkResponse({ type: AutopilotSettingsDto })
  resume(@CurrentUser('sub') userId: string) {
    return this.autopilot.resume(userId);
  }
}
