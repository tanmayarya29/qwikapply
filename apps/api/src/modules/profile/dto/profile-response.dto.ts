import { ApiProperty } from '@nestjs/swagger';
import { REMOTE_PREFERENCES, SALARY_PERIODS } from './profile.dto';

import { PROFILE_SITES, type ProfileSite } from '../profile-check';

export class ApplicationProfileDto {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  willingToRelocate: boolean | null;
  @ApiProperty({ enum: REMOTE_PREFERENCES, nullable: true })
  remotePreference: (typeof REMOTE_PREFERENCES)[number] | null;
  salaryExpectation: number | null;
  salaryCurrency: string;
  @ApiProperty({ enum: SALARY_PERIODS })
  salaryPeriod: (typeof SALARY_PERIODS)[number];
  noticePeriodDays: number | null;
  earliestStartDate: Date | null;
  yearsExperience: number | null;
  /** Free-form answers; also holds flags such as lateHoursOk. */
  @ApiProperty({ type: 'object', additionalProperties: true })
  extra: Record<string, unknown>;
}

export const SETUP_FIELDS = ['details', 'roles', 'locations', 'experience', 'timezone'] as const;

export class SetupResultDto {
  /** The settings that were blank and are now filled from the resume and the browser. */
  @ApiProperty({ enum: SETUP_FIELDS, isArray: true })
  filled: (typeof SETUP_FIELDS)[number][];
}

export class SkillDemandDto {
  skill: string;
  /** How many of the user's matched jobs mention it. */
  jobs: number;
}

export class ProfileFindingDto {
  ok: boolean;
  title: string;
  detail: string;
}

export class ProfileCheckResultDto {
  hasResume: boolean;
  jobsCompared: number;
  headline: string;
  /** In characters; null where the site states no limit. */
  headlineLimit: number | null;
  about: string;
  aboutLimit: number | null;
  skills: SkillDemandDto[];
  /** Out of 100; null until a profile is given. */
  score: number | null;
  findings: ProfileFindingDto[];
}

export class ProfileJobDto {
  title: string;
  company: string;
  dates: string;
}

/** On the profile and not on the resume. */
export class MissingFactsDto {
  skills: SkillDemandDto[];
  jobs: ProfileJobDto[];
}

export class SiteProfileDto {
  /** The extension reads this profile once a week. */
  on: boolean;
  /** It was asked for and has not been read yet. */
  waiting: boolean;
  readAt: Date | null;
  /** Only the start of the skills could be read, so the check leaves them out. */
  partial: boolean;
  check: ProfileCheckResultDto | null;
  missing: MissingFactsDto | null;
}

export class DueSitesDto {
  @ApiProperty({ enum: PROFILE_SITES, isArray: true })
  due: ProfileSite[];
}
