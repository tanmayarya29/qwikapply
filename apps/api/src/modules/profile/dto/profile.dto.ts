import {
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

export const REMOTE_PREFERENCES = ['remote', 'hybrid', 'onsite', 'any'] as const;
export const SALARY_PERIODS = ['year', 'month', 'hour'] as const;
export const WORK_AUTHORIZATIONS = ['citizen', 'permanent_resident', 'work_visa', 'needs_sponsorship'] as const;

@ValidatorConstraint({ name: 'workAuthorizationMap', async: false })
export class WorkAuthorizationConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).every(
      ([k, v]) => /^[A-Z]{2}$/.test(k) && (WORK_AUTHORIZATIONS as readonly string[]).includes(v as string),
    );
  }
  defaultMessage() {
    return `workAuthorization must map ISO country codes (e.g. "US") to one of ${WORK_AUTHORIZATIONS.join(', ')}`;
  }
}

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
  @IsOptional() @IsObject() @Validate(WorkAuthorizationConstraint) workAuthorization?: Record<string, string>;
  @IsOptional() @IsBoolean() requiresSponsorship?: boolean;
  @IsOptional() @IsBoolean() willingToRelocate?: boolean;
  @IsOptional() @IsIn(REMOTE_PREFERENCES as unknown as string[]) remotePreference?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) salaryExpectation?: number;
  @IsOptional() @IsString() @Matches(/^[A-Z]{3}$/, { message: 'salaryCurrency must be a 3-letter uppercase ISO code' }) salaryCurrency?: string;
  @IsOptional() @IsIn(SALARY_PERIODS as unknown as string[]) salaryPeriod?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) noticePeriodDays?: number;
  @IsOptional() @IsDateString() earliestStartDate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(60) yearsExperience?: number;
  @IsOptional() @IsBoolean() eeoOptIn?: boolean;
  @IsOptional() @IsObject() @Validate(StringMapConstraint) eeo?: Record<string, string>;
  @IsOptional() @IsObject() @Validate(StringMapConstraint) extra?: Record<string, string>;
  /** Standing consent: let QwikApply tick "I acknowledge the privacy notice" items. Stored in `extra`. Never assumed. */
  @IsOptional() @IsBoolean() acknowledgePrivacyNotices?: boolean;
}
