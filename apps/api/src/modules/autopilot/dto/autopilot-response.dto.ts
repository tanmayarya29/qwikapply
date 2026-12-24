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
  /** LinkedIn scan: scans per day (1-6, admins 1-12). */
  scanMaxPerDay: number;
  /** LinkedIn scan: minimum minutes between two scans (60-720). */
  scanMinGapMinutes: number;
  /** LinkedIn scan: result pages read per search (1-5). */
  scanMaxPages: number;
  /** LinkedIn scan: searches per scan run (1-20, admins 1-50); successive scans rotate through all role x location combinations. */
  scanSearches: number;
  /** false: LinkedIn tasks still list for manual fill but are never auto-submitted. */
  linkedinApplyEnabled: boolean;
  /** LinkedIn applications per day through the extension (0-40, admins 0-100); your general dailyCap still applies. */
  linkedinDailyCap: number;
  /** Minimum seconds between two LinkedIn applications (120-1800); the actual gap adds up to 75% random extra. */
  linkedinMinGapSeconds: number;
  /** false: autopilot never queues or runs ATS (non-LinkedIn) applications on the server; "Apply now" still works. */
  serverApplyEnabled: boolean;
  /** How many of your applications may run on the server at once (1-5, admins 1-10; also capped by the worker). */
  serverParallel: number;
  /** 2 lets a LinkedIn scan run while an application is in progress (separate background tab). */
  extensionTabs: number;
  /** LinkedIn search tabs the extension scan runs at once (1-5, admins 1-8). */
  scanParallel: number;
}

export class RangeDto {
  min: number;
  max: number;
}

/** The ceilings that apply to the calling user; out-of-range values are rejected with 400. */
export class AutomationLimitsDto {
  scanMaxPerDay: RangeDto;
  scanMinGapMinutes: RangeDto;
  scanMaxPages: RangeDto;
  scanSearches: RangeDto;
  linkedinDailyCap: RangeDto;
  linkedinMinGapSeconds: RangeDto;
  serverParallel: RangeDto;
  extensionTabs: RangeDto;
  scanParallel: RangeDto;
  /** Global worker concurrency; serverParallel is also capped by it at run time. */
  workerConcurrency: number;
}

export class AutopilotSettingsWithLimitsDto extends AutopilotSettingsDto {
  limits: AutomationLimitsDto;
}
