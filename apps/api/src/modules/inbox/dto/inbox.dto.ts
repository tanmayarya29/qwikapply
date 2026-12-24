import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const INBOX_KINDS = ['question', 'approval', 'login', 'captcha', 'info'] as const;
export const INBOX_STATUSES = ['open', 'answered', 'dismissed', 'expired'] as const;

export type InboxKind = (typeof INBOX_KINDS)[number];

export class ListInboxQueryDto {
  @IsOptional() @IsIn(INBOX_STATUSES as unknown as string[]) status?: (typeof INBOX_STATUSES)[number];
  @IsOptional() @IsIn(INBOX_KINDS as unknown as string[]) kind?: InboxKind;
  @IsOptional() @IsString() @MaxLength(100) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

export class AnswerQuestionsDto {
  /** Question group id -> answer */
  @IsObject() answers: Record<string, string>;
}

export class AnswerInboxItemDto {
  /** question items: map of question key -> answer */
  @IsOptional() @IsObject() answers?: Record<string, string>;
  /** approval items */
  @IsOptional() @IsBoolean() approved?: boolean;
}
