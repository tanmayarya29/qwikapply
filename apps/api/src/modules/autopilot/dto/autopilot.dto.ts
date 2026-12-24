import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { isValidTimezone } from '../autopilot-policy';
import { ABSOLUTE_RANGES as R } from '../automation-controls';

export const AUTOPILOT_MODES = ['review', 'auto_threshold', 'full_auto'] as const;

@ValidatorConstraint({ name: 'isTimezone', async: false })
export class IsTimezoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return isValidTimezone(value);
  }
  defaultMessage() {
    return 'timezone must be a valid IANA timezone';
  }
}

@ValidatorConstraint({ name: 'platformCaps', async: false })
export class PlatformCapsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).every(
      ([k, v]) => k.length > 0 && k.length <= 50 && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 200,
    );
  }
  defaultMessage() {
    return 'perPlatformDailyCap must map platform names to integers 0..200';
  }
}

export class UpdateAutopilotDto {
  @IsOptional() @IsIn(AUTOPILOT_MODES as unknown as string[]) mode?: (typeof AUTOPILOT_MODES)[number];
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100) minMatchScore?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) autoApplyThreshold?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) dailyCap?: number;
  @IsOptional() @IsObject() @Validate(PlatformCapsConstraint) perPlatformDailyCap?: Record<string, number>;
  @IsOptional() @IsInt() @Min(0) @Max(365) companyCooldownDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(23) activeHoursStart?: number;
  @IsOptional() @IsInt() @Min(0) @Max(23) activeHoursEnd?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  activeDays?: number[];

  @IsOptional() @IsString() @Validate(IsTimezoneConstraint) timezone?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(200, { each: true }) includeCompanies?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(200, { each: true }) excludeCompanies?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(200, { each: true }) includeKeywords?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(200, { each: true }) excludeKeywords?: string[];
  @IsOptional() @IsBoolean() tailorResume?: boolean;
  /** Same effect as POST /autopilot/pause or /resume; accepted here so the settings form can save it with everything else. */
  @IsOptional() @IsBoolean() paused?: boolean;

  // Automation controls. The DTO enforces the widest range (admins); AutopilotService rejects values above the
  // caller's own ceiling with a 400 (never clamps silently).
  @IsOptional() @IsInt() @Min(R.scanMaxPerDay.min) @Max(R.scanMaxPerDay.max) scanMaxPerDay?: number;
  @IsOptional() @IsInt() @Min(R.scanMinGapMinutes.min) @Max(R.scanMinGapMinutes.max) scanMinGapMinutes?: number;
  @IsOptional() @IsInt() @Min(R.scanMaxPages.min) @Max(R.scanMaxPages.max) scanMaxPages?: number;
  @IsOptional() @IsInt() @Min(R.scanSearches.min) @Max(R.scanSearches.max) scanSearches?: number;
  @IsOptional() @IsBoolean() linkedinApplyEnabled?: boolean;
  @IsOptional() @IsInt() @Min(R.linkedinDailyCap.min) @Max(R.linkedinDailyCap.max) linkedinDailyCap?: number;
  @IsOptional() @IsInt() @Min(R.linkedinMinGapSeconds.min) @Max(R.linkedinMinGapSeconds.max) linkedinMinGapSeconds?: number;
  @IsOptional() @IsBoolean() serverApplyEnabled?: boolean;
  @IsOptional() @IsInt() @Min(R.serverParallel.min) @Max(R.serverParallel.max) serverParallel?: number;
  @IsOptional() @IsInt() @Min(R.extensionTabs.min) @Max(R.extensionTabs.max) extensionTabs?: number;
  @IsOptional() @IsInt() @Min(R.scanParallel.min) @Max(R.scanParallel.max) scanParallel?: number;
}
