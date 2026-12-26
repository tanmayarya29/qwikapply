import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { BODY_LIMIT, MAX_FOLLOW_UPS, PURPOSES, type Purpose, SUBJECT_LIMIT } from '../email-text';

export const MAX_DAILY_CAP = 20;

export class PublishedAddressDto {
  email: string;
  /** The sentence in the posting that gives this address. */
  context: string;
}

export class RecruiterEmailSettingsDto {
  enabled: boolean;
  dailyCap: number;
  /** First emails are written and sent without asking each time. */
  autoSend: boolean;
  /** The mailbox the emails go out from. */
  mailbox: string | null;
  /** False when no mailbox is connected, or it was connected for reading only. */
  canSend: boolean;
  /** True while only the app's test addresses can receive anything. */
  testOnly: boolean;
}

export class UpdateRecruiterEmailSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DAILY_CAP)
  dailyCap?: number;

  @IsOptional()
  @IsBoolean()
  autoSend?: boolean;
}

export class CreateRecruiterEmailDto {
  @IsEmail()
  @MaxLength(254)
  toEmail: string;

  @ApiProperty({ enum: PURPOSES })
  @IsIn(PURPOSES)
  purpose: Purpose;
}

export class UpdateRecruiterEmailDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(SUBJECT_LIMIT)
  @Matches(/^[^\r\n]*$/, { message: 'subject must be one line' })
  subject?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(BODY_LIMIT)
  body?: string;

  /** The follow-ups to send if there is no reply. An empty list means none. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FOLLOW_UPS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(BODY_LIMIT, { each: true })
  followUps?: string[];

  @IsOptional()
  @IsBoolean()
  attachResume?: boolean;
}

class RecruiterEmailJobDto {
  title: string;
  company: string;
  url: string;
}

export class RecruiterEmailDto {
  id: string;
  applicationId: string;
  @ApiProperty({ enum: PURPOSES })
  purpose: string;
  toEmail: string;
  @ApiProperty({ enum: ['posting', 'site', 'user'] })
  addressSource: string;
  subject: string;
  body: string;
  followUps: string[];
  attachResume: boolean;
  /** Written and released by automatic emails. */
  auto: boolean;
  @ApiProperty({ enum: ['draft', 'approved', 'active', 'replied', 'stopped', 'failed'] })
  status: string;
  @ApiProperty({ type: String, nullable: true, enum: ['by_you', 'opted_out', 'bounced', 'auto_reply', 'no_reply', 'job_closed', 'application_over', 'blocked', 'excluded'] })
  stopReason: string | null;
  /** refused: certainly not sent. unsure: it may have gone out. */
  @ApiProperty({ type: String, nullable: true, enum: ['refused', 'unsure'] })
  error: string | null;
  sentCount: number;
  lastSentAt: Date | null;
  nextSendAt: Date | null;
  createdAt: Date;
  /** Added to the end of every message. */
  optOut: string;
  job: RecruiterEmailJobDto;
}
