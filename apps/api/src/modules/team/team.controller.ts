import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AgentParamDto, AgentStatusDto, SetAgentPausedDto } from './dto/team.dto';
import { TeamService } from './team.service';

@Controller('team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  @ApiOkResponse({ type: [AgentStatusDto] })
  list(@CurrentUser('sub') userId: string) {
    return this.team.list(userId);
  }

  @Put(':key')
  @ApiOkResponse({ type: AgentStatusDto })
  setPaused(@CurrentUser('sub') userId: string, @Param() { key }: AgentParamDto, @Body() { paused }: SetAgentPausedDto) {
    return this.team.setPaused(userId, key, paused);
  }
}
