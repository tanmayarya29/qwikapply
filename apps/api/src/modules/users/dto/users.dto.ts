import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const WORK_MODES = ['remote', 'hybrid', 'onsite'] as const;
export const EXPERIENCE_LEVELS = ['internship', 'entry', 'associate', 'mid_senior', 'director', 'executive'] as const;
export const POSTED_WITHIN = ['day', 'week', 'month', 'any'] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;
}

export class AddPlatformAccountDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  platform: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  password?: string;
}

export class UpdatePreferencesDto {
  /** Comma-separated list of roles */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  roles?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  experienceLevel?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  salaryMin?: number;

  /** Comma-separated list of locations */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  locations?: string;

  @IsOptional()
  @IsBoolean()
  remoteOnly?: boolean;

  /** Any of remote, hybrid, onsite. Empty means no preference. Remote alone also turns on remote-only matching. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(WORK_MODES as unknown as string[], { each: true })
  workModes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn(EMPLOYMENT_TYPES as unknown as string[], { each: true })
  employmentTypes?: string[];

  /** LinkedIn experience levels to search (empty = fall back to the older single experienceLevel). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsIn(EXPERIENCE_LEVELS as unknown as string[], { each: true })
  experienceLevels?: string[];

  /** Skip jobs asking for more years of experience than this (0-15). null clears the limit. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(15)
  maxYearsRequired?: number | null;

  /** Skip jobs that state a graduation year/batch not in this list. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(2000, { each: true })
  @Max(2100, { each: true })
  graduationYears?: number[];

  /** How old a post may be: on LinkedIn and, for day and week, on every other source too. */
  @IsOptional()
  @IsIn(POSTED_WITHIN as unknown as string[])
  postedWithin?: (typeof POSTED_WITHIN)[number];

  /** Search every role x location combination (rotating) instead of only the top pairs. */
  @IsOptional()
  @IsBoolean()
  searchAllCombinations?: boolean;

  /** Send LinkedIn's experience-level and job-type filters. */
  @IsOptional()
  @IsBoolean()
  sendLevelFilter?: boolean;

  /** Match jobs in other countries when, and only when, a visa is offered or the employer is on an official sponsor list. */
  @IsOptional()
  @IsBoolean()
  abroadIfSponsored?: boolean;

  /** Terms a good job mentions. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  includeKeywords?: string[];

  /** Jobs mentioning any of these in the title or the start of the description are skipped. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  excludeKeywords?: string[];
}

export class JobPreferencesDto {
  @ApiProperty({ type: [String] }) roles: string[];
  @ApiProperty({ type: [String] }) locations: string[];
  remoteOnly: boolean;
  abroadIfSponsored: boolean;
  @ApiProperty({ type: [String], enum: WORK_MODES }) workModes: string[];
  @ApiProperty({ type: [String], enum: EMPLOYMENT_TYPES }) employmentTypes: string[];
  experienceLevel: string | null;
  @ApiProperty({ type: [String], enum: EXPERIENCE_LEVELS }) experienceLevels: string[];
  /** null = no limit. */
  @ApiProperty({ type: Number, nullable: true }) maxYearsRequired: number | null;
  @ApiProperty({ type: [Number] }) graduationYears: number[];
  @ApiProperty({ enum: POSTED_WITHIN }) postedWithin: string;
  searchAllCombinations: boolean;
  sendLevelFilter: boolean;
  salaryMin: number | null;
  @ApiProperty({ type: [String] }) includeKeywords: string[];
  @ApiProperty({ type: [String] }) excludeKeywords: string[];
}
