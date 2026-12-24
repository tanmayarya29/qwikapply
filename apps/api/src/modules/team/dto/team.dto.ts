import { IsBoolean, IsIn } from 'class-validator';
import { AGENTS, type AgentKey } from '../agent-pauses';

export class AgentParamDto {
  @IsIn(AGENTS)
  key: AgentKey;
}

export class SetAgentPausedDto {
  @IsBoolean()
  paused: boolean;
}

export class AgentNeedDto {
  text: string;
  /** Page of the app where the user can do it. */
  link: string;
}

export class AgentStatusDto {
  /** finder | applier | referrals | linkedin | mail */
  key: string;
  paused: boolean;
  /** True while its work runs right now. */
  working: boolean;
  /** What it is doing, or what it waits for. One sentence. */
  doing: string;
  /** What it did in the last 24 hours, newest work first. */
  did: string[];
  needs: AgentNeedDto[];
  lastRunAt: Date | null;
  /** The last run failed. */
  failed: boolean;
}
