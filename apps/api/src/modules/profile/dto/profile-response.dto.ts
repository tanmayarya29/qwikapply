import { ApiProperty } from '@nestjs/swagger';
import { REMOTE_PREFERENCES, SALARY_PERIODS } from './profile.dto';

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

export class LinkedInTipDto {
  @ApiProperty({ enum: ['headline', 'about', 'skills', 'experience'] })
  area: 'headline' | 'about' | 'skills' | 'experience';
  text: string;
}

export class LinkedInSuggestionsDto {
  hasResume: boolean;
  jobsCompared: number;
  headline: string;
  about: string;
  skills: SkillDemandDto[];
  tips: LinkedInTipDto[];
}
