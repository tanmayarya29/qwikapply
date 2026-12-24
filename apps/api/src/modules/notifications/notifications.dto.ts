import { Type } from 'class-transformer';
import { IsArray, IsDefined, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export class MarkReadDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ids?: string[];

  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class UpdateNotificationSettingsDto {
  @IsOptional() @IsBoolean() inApp?: boolean;
  @IsOptional() @IsBoolean() email?: boolean;
  @IsOptional() @IsBoolean() telegram?: boolean;
  @IsOptional() @IsBoolean() push?: boolean;

  @IsOptional()
  @IsIn(['instant', 'daily'])
  digest?: 'instant' | 'daily';

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt() @Min(0) @Max(23)
  quietStart?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt() @Min(0) @Max(23)
  quietEnd?: number | null;
}

export class PushKeysDto {
  @IsString() @IsNotEmpty() @MaxLength(256) p256dh!: string;
  @IsString() @IsNotEmpty() @MaxLength(256) auth!: string;
}

/** Shape of PushSubscription.toJSON() from the browser (expirationTime is ignored). */
export class PushSubscribeDto {
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  @MaxLength(2048)
  endpoint!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys!: PushKeysDto;

  @IsOptional()
  expirationTime?: number | null;
}

export class PushUnsubscribeDto {
  @IsString() @IsNotEmpty() @MaxLength(2048) endpoint!: string;
}
