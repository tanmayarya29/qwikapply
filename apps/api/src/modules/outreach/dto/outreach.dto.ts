import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { OUTREACH_KINDS, REFERRAL_LIMIT, type OutreachKind } from '../outreach-text';

export const OUTREACH_STATUSES = ['draft', 'sent', 'replied', 'dismissed'] as const;
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number];

export class CreateOutreachDto {
  @IsIn(OUTREACH_KINDS)
  kind: OutreachKind;
}

export class UpdateOutreachDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(REFERRAL_LIMIT)
  text?: string;

  @IsOptional() @IsIn(OUTREACH_STATUSES)
  status?: OutreachStatus;
}

export class OutreachJobDto {
  title: string;
  url: string;
  company: string;
  matchScore: number | null;
  matchReason: string | null;
  /** The user saved this job from a LinkedIn post. */
  fromPost: boolean;
  /** A hiring address the posting itself gives out. */
  hiringEmail: string | null;
}

export class OutreachDto {
  id: string;
  applicationId: string;
  @ApiProperty({ enum: OUTREACH_KINDS }) kind: OutreachKind;
  text: string;
  /** Longest text the place it is sent from accepts. */
  maxLength: number;
  @ApiProperty({ enum: OUTREACH_STATUSES }) status: OutreachStatus;
  sentAt: Date | null;
  createdAt: Date;
  job: OutreachJobDto;
}
