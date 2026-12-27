import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, Length, MaxLength, ValidateNested } from 'class-validator';
import { GOV_HITL_KINDS, type GovHitlKind } from '../../agents/specialized/gov-apply.agent';
import { SECTORS } from '../sources';

export const GOV_STATUSES = ['saved', 'applying', 'applied'] as const;
export type GovStatus = (typeof GOV_STATUSES)[number];

export class GovAgeLimitsDto {
  /** Highest age in years by category: UR, EWS, OBC, SC, ST. */
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  limits: Record<string, number>;
  extraForDisability: number | null;
  minimum?: number | null;
  /** The day the age is counted on (YYYY-MM-DD). Without it, the closing date. */
  on?: string;
  /** True when the limit itself is already too old. */
  under?: boolean;
}

export class GovJobDto {
  id: string;
  /** The reader it came from, or "user" when the user added it. */
  source: string;
  @ApiProperty({ enum: SECTORS })
  sector: string;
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
  /** Whether its openings are listed here. */
  listed: boolean;
  /** When its list was last read without an error. */
  readAt: Date | null;
  /** Why it is only linked, or why its list is out of date. */
  note: string | null;
}

export class GovJobsDto {
  jobs: GovJobDto[];
  sites: OfficialSiteDto[];
  /** When any official list was last read without an error. */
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

export class GovPlanFieldDto {
  @IsString()
  @Length(1, 300)
  key: string;

  @IsString()
  @MaxLength(1000)
  label: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  fieldType?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class GovPlanRequestDto {
  @IsString()
  @Length(8, 2000)
  url: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  jobTitle?: string;

  @IsArray()
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => GovPlanFieldDto)
  fields: GovPlanFieldDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => GovPlanFieldDto)
  uploads?: GovPlanFieldDto[];
}

export class GovPlanFillActionDto {
  key: string;
  label: string;
  @ApiProperty({ enum: ['gov_detail', 'gov_document'] })
  source: 'gov_detail' | 'gov_document';
  targetKey: string;
}

export class GovPlanHitlGateDto {
  key: string;
  label: string;
  @ApiProperty({ enum: GOV_HITL_KINDS })
  kind: GovHitlKind;
  reason: string;
  blocking: boolean;
}

export class GovPlanTraceStepDto {
  step: number;
  thought: string;
  action: string;
  observation: string;
  @ApiProperty({ enum: ['ready', 'needs_human', 'blocked'] })
  status: 'ready' | 'needs_human' | 'blocked';
}

export class GovApplyPlanDto {
  @ApiProperty({ enum: ['react_llm', 'deterministic'] })
  mode: 'react_llm' | 'deterministic';
  summary: string;
  canAutoFill: boolean;
  fillActions: GovPlanFillActionDto[];
  hitlGates: GovPlanHitlGateDto[];
  trace: GovPlanTraceStepDto[];
}

export class GovQueueJobDto {
  id: string;
  title: string;
  recruiter: string;
  applyUrl: string;
  closesAt: Date | null;
  @ApiProperty({ enum: GOV_STATUSES, nullable: true })
  status: string | null;
  feeRupees: number | null;
}

export class GovQueueDto {
  /** True when showing jobs the user explicitly saved/started; false when showing top open official jobs. */
  savedOnly: boolean;
  savedCount: number;
  openCount: number;
  jobs: GovQueueJobDto[];
}
