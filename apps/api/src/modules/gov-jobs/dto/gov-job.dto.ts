import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export const GOV_STATUSES = ['saved', 'applying', 'applied'] as const;
export type GovStatus = (typeof GOV_STATUSES)[number];

export class GovAgeLimitsDto {
  /** Highest age in years by category: UR, EWS, OBC, SC, ST. */
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  limits: Record<string, number>;
  extraForDisability: number | null;
}

export class GovJobDto {
  id: string;
  @ApiProperty({ enum: ['upsc', 'user'] })
  source: string;
  @ApiProperty({ enum: ['exam', 'post'] })
  kind: string;
  title: string;
  organisation: string | null;
  recruiter: string;
  noticeNo: string | null;
  vacancies: number | null;
  payLevel: string | null;
  @ApiProperty({ type: GovAgeLimitsDto, nullable: true })
  ageLimits: GovAgeLimitsDto | null;
  qualifications: string[];
  feeRupees: number | null;
  feeExempt: string | null;
  departmental: boolean;
  opensAt: Date | null;
  closesAt: Date | null;
  examDate: Date | null;
  noticeUrl: string;
  applyUrl: string;
  checkedAt: Date;
  @ApiProperty({ enum: GOV_STATUSES, nullable: true })
  status: string | null;
}

export class OfficialSiteDto {
  name: string;
  covers: string;
  url: string;
  listed: boolean;
}

export class GovJobsDto {
  jobs: GovJobDto[];
  sites: OfficialSiteDto[];
  /** When the official lists were last read without an error. */
  readAt: Date | null;
}

export class CheckLinkDto {
  @IsString()
  @Length(3, 2000)
  url: string;
}

export class LinkCheckDto {
  official: boolean;
  host: string;
  reason: string;
}

export class AddGovJobDto {
  @IsString()
  @Length(3, 200)
  title: string;

  @IsString()
  @Length(3, 2000)
  url: string;

  /** The last day to apply, as printed in the notice. */
  @IsOptional()
  @IsDateString()
  closesOn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  recruiter?: string;
}

export class GovStatusDto {
  @ApiProperty({ enum: [...GOV_STATUSES, 'none'] })
  @IsIn([...GOV_STATUSES, 'none'])
  status: GovStatus | 'none';
}
