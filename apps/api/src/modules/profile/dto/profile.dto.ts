import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PROFILE_SITES, type ProfileSite } from '../profile-check';

export const REMOTE_PREFERENCES = ['remote', 'hybrid', 'onsite', 'any'] as const;
export const SALARY_PERIODS = ['year', 'month', 'hour'] as const;

@ValidatorConstraint({ name: 'stringMap', async: false })
export class StringMapConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const entries = Object.entries(value);
    return entries.length <= 100 && entries.every(([k, v]) => k.length <= 100 && typeof v === 'string' && v.length <= 2000);
  }
  defaultMessage() {
    return 'must be an object of string values (max 100 entries)';
  }
}

export class UpdateApplicationProfileDto {
  @IsOptional() @IsString() @MaxLength(100) firstName?: string;
  @IsOptional() @IsString() @MaxLength(100) lastName?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(100) country?: string;
  @IsOptional() @IsUrl() @MaxLength(500) linkedinUrl?: string;
  @IsOptional() @IsUrl() @MaxLength(500) githubUrl?: string;
  @IsOptional() @IsUrl() @MaxLength(500) portfolioUrl?: string;
  @IsOptional() @IsBoolean() willingToRelocate?: boolean;
  @IsOptional() @IsIn(REMOTE_PREFERENCES as unknown as string[]) remotePreference?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) salaryExpectation?: number;
  @IsOptional() @IsString() @Matches(/^[A-Z]{3}$/, { message: 'salaryCurrency must be a 3-letter uppercase ISO code' }) salaryCurrency?: string;
  @IsOptional() @IsIn(SALARY_PERIODS as unknown as string[]) salaryPeriod?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) noticePeriodDays?: number;
  @IsOptional() @IsDateString() earliestStartDate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(60) yearsExperience?: number;
  @IsOptional() @IsObject() @Validate(StringMapConstraint) extra?: Record<string, string>;
}

export class SetupDto {
  /** The browser's time zone, such as Asia/Kolkata. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

/** The user's own profile page on a job site, pasted. Leave the text out, and send no file, to get only the drafts. */
export class ProfileCheckDto {
  @IsIn(PROFILE_SITES)
  @ApiProperty({ enum: PROFILE_SITES })
  site: ProfileSite;

  @IsOptional()
  @IsString()
  @MaxLength(60000)
  text?: string;
}

export class SiteParamDto {
  @IsIn(PROFILE_SITES)
  @ApiProperty({ enum: PROFILE_SITES })
  site: ProfileSite;
}

/** From the extension: the user's own profile page, as they see it. */
export class ReadSiteProfileDto extends SiteParamDto {
  @IsString()
  @MaxLength(60000)
  text: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  skills?: string[];

  /** The site showed only the start of the skills. */
  @IsOptional()
  @IsBoolean()
  partial?: boolean;
}

export class AddSkillsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  skills: string[];
}
