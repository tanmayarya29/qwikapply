import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const SITE_ACCOUNT_EVENTS = ['sign_in_tried', 'signed_in', 'failed', 'no_account', 'create_started', 'created', 'exists'] as const;

export class SiteCheckDto {
  @IsString() @MaxLength(300) url!: string;
}

export class SiteCodeDto {
  @IsString() @MaxLength(300) url!: string;
  /** When the site was asked to send it, in milliseconds. */
  @IsInt() since!: number;
}
export class SiteCodeResultDto {
  /** false: no mailbox to look in, so there is no point in asking again. */
  mailbox!: boolean;
  @ApiProperty({ type: String, nullable: true })
  code!: string | null;
}

export class SiteEventDto {
  @IsString() @MaxLength(300) url!: string;
  @IsIn(SITE_ACCOUNT_EVENTS as unknown as string[]) event!: (typeof SITE_ACCOUNT_EVENTS)[number];
}

export class SiteAccountsSettingDto {
  @IsOptional() @IsBoolean() signIn?: boolean;
  @IsOptional() @IsBoolean() create?: boolean;
}

export class SiteAccountsSwitchSettingDto {
  @IsBoolean() enabled!: boolean;
  /** One site only. Left out: every site. */
  @IsOptional() @IsString() @MaxLength(253) @Matches(/^[a-z0-9.-]+$/) host?: string;
}

export class SitePermissionDto {
  allowed!: boolean;
  /** Plain words for the user; empty when allowed. */
  reason!: string;
}

export class SiteCheckResultDto {
  signIn!: SitePermissionDto;
  create!: SitePermissionDto;
  /** The email a new account gets. */
  email!: string;
  /** Whether this user may keep a login for this address at all. */
  mayStore!: boolean;
}

export class SiteAccountsStatusDto {
  /** false when an admin has stopped it for everyone. */
  available!: boolean;
  signIn!: boolean;
  create!: boolean;
  /** false: only test pages until the vault has passed an outside security test. */
  realSites!: boolean;
  /** This user chose to use every job site without us checking its terms. */
  anySite!: boolean;
  /** Sites where accounts may be created. */
  createHosts!: string[];
}

export class SiteAccountsSwitchDto {
  enabled!: boolean;
  /** Sites stopped one by one. */
  stoppedHosts!: string[];
}
