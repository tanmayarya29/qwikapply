import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUrl, MaxLength, ValidateNested } from 'class-validator';
import { ALERT_ONLY_SITES, type AlertOnlySite } from '../../job-leads/alert-email';
import { AnswerFieldDto } from './extension.dto';
import { EasyApplyRulesDto, LinkedInProfileDto } from './extension-response.dto';

export class SiteApplySettingDto {
  @IsBoolean() enabled!: boolean;
  /** Must be true when switching on: the user has read that the site may block the account. */
  @IsOptional() @IsBoolean() acceptRisk?: boolean;
}

export class SiteApplyStatusDto {
  @ApiProperty({ enum: ALERT_ONLY_SITES })
  site: AlertOnlySite;
  /** Whether this account may use it at all. */
  available: boolean;
  enabled: boolean;
  /** An application may start right now. */
  allowed: boolean;
  /** Plain words for the user; empty when allowed. */
  reason: string;
  nextAllowedAt: Date | null;
  startedToday: number;
  dailyLimit: number;
  /** null: the extension has not looked yet. */
  signedIn: boolean | null;
  checkedAt: Date | null;
}

/** An application the extension began on a site and that the app cannot call sent. */
export class SiteUnfinishedDto {
  @ApiProperty({ enum: ALERT_ONLY_SITES })
  site: AlertOnlySite;
  applicationId: string;
  url: string;
  title: string;
  company: string;
  /** Apply was pressed without a confirmation. False: nothing went out yet, so it may be tried again. */
  pressed: boolean;
}

/** What the user's own extension needs to judge the jobs a site shows them. */
export class SiteApplyFactsDto {
  @ApiProperty({ type: () => SiteApplyStatusDto, isArray: true })
  sites: SiteApplyStatusDto[];
  profile: LinkedInProfileDto | null;
  rules: EasyApplyRulesDto;
  @ApiProperty({ type: () => SiteUnfinishedDto, isArray: true })
  unfinished: SiteUnfinishedDto[];
}

export class SiteSignInDto {
  @IsBoolean() signedIn!: boolean;
}

export class SiteApplyStartDto {
  /** The job's own page on the site. */
  @IsUrl() @MaxLength(2048) url!: string;
  @IsString() @MaxLength(300) title!: string;
  @IsString() @MaxLength(200) company!: string;
  @IsOptional() @IsString() @MaxLength(300) location?: string;
}

export const SITE_APPLY_STOPS = ['captcha', 'warning', 'login_wall', 'question_unanswered', 'form_changed', 'unconfirmed', 'not_sent', 'error'] as const;

export class SiteApplyResultDto {
  @IsIn(['submitted', 'stopped']) outcome!: 'submitted' | 'stopped';
  @IsOptional() @IsIn(SITE_APPLY_STOPS as unknown as string[]) reason?: (typeof SITE_APPLY_STOPS)[number];
  /** What the form asks and nobody has answered yet, for the Inbox. */
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => AnswerFieldDto) questions?: AnswerFieldDto[];
}

export class SiteHoldDto {
  @IsIn(['captcha', 'warning']) reason!: 'captcha' | 'warning';
}
