import { ApiProperty } from '@nestjs/swagger';
import { AUTOPILOT_MODES } from './autopilot.dto';

export class AutopilotSettingsDto {
  id: string;
  /** review: you approve each; auto_threshold: auto-apply at or above autoApplyThreshold; full_auto: everything. */
  @ApiProperty({ enum: AUTOPILOT_MODES })
  mode: (typeof AUTOPILOT_MODES)[number];
  paused: boolean;
  /** Run everything except the final submit click. */
  dryRun: boolean;
  minMatchScore: number;
  autoApplyThreshold: number;
  dailyCap: number;
  /** Per-platform overrides of dailyCap. */
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  perPlatformDailyCap: Record<string, number>;
  companyCooldownDays: number;
  activeHoursStart: number;
  activeHoursEnd: number;
  /** ISO weekdays, 1=Mon..7=Sun. */
  @ApiProperty({ type: [Number] })
  activeDays: number[];
  timezone: string;
  @ApiProperty({ type: [String] })
  includeCompanies: string[];
  @ApiProperty({ type: [String] })
  excludeCompanies: string[];
  @ApiProperty({ type: [String] })
  includeKeywords: string[];
  @ApiProperty({ type: [String] })
  excludeKeywords: string[];
  tailorResume: boolean;
  /** LinkedIn Easy Apply. Changed through PUT /easy-apply, which asks the user to accept the risk first. */
  linkedinApplyEnabled: boolean;
  /** Easy Apply forms the extension may start per day (1-25). */
  linkedinDailyCap: number;
  /** Minimum seconds between two Easy Apply forms (120-3600). */
  linkedinMinGapSeconds: number;
  /** true: only fill jobs that pass the job preferences and the keyword and company lists. */
  linkedinOnlyMatching: boolean;
  /** false: autopilot never queues or runs ATS (non-LinkedIn) applications on the server; "Apply now" still works. */
  serverApplyEnabled: boolean;
  /** How many of your applications may run on the server at once (1-5, admins 1-10; also capped by the worker). */
  serverParallel: number;
  /** Agents the user paused. */
  pausedAgents: string[];
}

export class RangeDto {
  min: number;
  max: number;
}

/** The ceilings that apply to the calling user; out-of-range values are rejected with 400. */
export class AutomationLimitsDto {
  /** The plan sets the most applications a day. */
  dailyCap: RangeDto;
  linkedinDailyCap: RangeDto;
  linkedinMinGapSeconds: RangeDto;
  serverParallel: RangeDto;
  /** Global worker concurrency; serverParallel is also capped by it at run time. */
  workerConcurrency: number;
}

export class AutopilotSettingsWithLimitsDto extends AutopilotSettingsDto {
  limits: AutomationLimitsDto;
}

export class AiStatusDto {
  /** false: neither the user nor the server has an AI key. */
  configured: boolean;
  /** Set when every model is used up: when the first one is back. */
  availableAt: Date | null;
  /** Matched jobs that AI has not scored yet. */
  waiting: number;
}
