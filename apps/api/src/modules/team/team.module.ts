import { Module } from '@nestjs/common';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { TeamController } from './team.controller';
import { TeamService } from './team.service';

@Module({ imports: [AutopilotModule], controllers: [TeamController], providers: [TeamService] })
export class TeamModule {}
