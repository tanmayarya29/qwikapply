import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  IsInt,
  ValidateNested,
} from 'class-validator';

export const FIELD_TYPES = ['text', 'textarea', 'select', 'radio', 'checkbox', 'file', 'email', 'tel', 'url', 'number', 'date'] as const;

export const TASK_OUTCOMES = ['submitted', 'abandoned', 'needs_input', 'failed', 'external', 'skipped'] as const;

export class CreateDeviceDto {
  @IsString() @Length(4, 32) code!: string;
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  /** The user must explicitly consent to the extension acting on their behalf. Raw value kept (no implicit conversion). */
  @Transform(({ obj }) => obj.consent)
  @Equals(true, { message: 'Consent is required to link the extension' })
  consent!: boolean;
}

export class AutoApplyDto {
  @IsBoolean() enabled!: boolean;
}

export class AnswerFieldDto {
  @IsString() @MaxLength(300) key!: string;
  @IsString() @MaxLength(1000) label!: string;
  @IsIn(FIELD_TYPES as unknown as string[]) fieldType!: (typeof FIELD_TYPES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) @MaxLength(300, { each: true }) options?: string[];
  @IsBoolean() required!: boolean;
}

export class AnswersRequestDto {
  @IsString() @MaxLength(2048) url!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AnswerFieldDto) fields!: AnswerFieldDto[];
}

export class TaskResultDto {
  @IsIn(TASK_OUTCOMES as unknown as string[]) outcome!: (typeof TASK_OUTCOMES)[number];
  @IsOptional() @IsString() @MaxLength(2048) pageUrl?: string;
  /** needs_input / failed: short machine reason, e.g. question_unanswered, captcha, login_wall. skipped: plain-English why. */
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  /** needs_input: the required fields the extension could not answer. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AnswerFieldDto) questions?: AnswerFieldDto[];
  /** external: where the Apply button leads. */
  @IsOptional() @IsString() @MaxLength(2048) externalUrl?: string;
}

export class SaveJobDto {
  @IsUrl({ require_tld: false }) @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
}

export class ScanJobDto {
  @IsString() @Matches(/^\d{6,15}$/) externalId!: string;
  @IsString() @Length(1, 300) title!: string;
  @IsString() @Length(1, 200) company!: string;
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  /** Must be an https LinkedIn /jobs/view/<id> URL (checked and canonicalised by the service). */
  @IsString() @MaxLength(2048) url!: string;
  @IsBoolean() isEasyApply!: boolean;
  @IsOptional() @IsString() @MaxLength(100) postedText?: string;
}

/** What the page reader saw on one results page; stored in the audit record so empty or short scans can be explained. */
export class ScanDiagDto {
  @IsOptional() @IsString() @MaxLength(100) visibility?: string;
  @IsOptional() @IsString() @MaxLength(100) path?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) domCards?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) embeddedCards?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) placeholders?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) occludableIds?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) scrolls?: number;
}

export class ScanResultsDto {
  /** Identifies one scan run (all searches of one run share it). Optional; absent = a run of its own. */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{8,64}$/) runId?: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,64}$/) searchId!: string;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ScanJobDto) jobs!: ScanJobDto[];
  @IsOptional() @ValidateNested() @Type(() => ScanDiagDto) diag?: ScanDiagDto;
}
