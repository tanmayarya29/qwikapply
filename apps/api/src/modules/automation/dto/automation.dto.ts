import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ApplyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  applicationId: string;
}

export class UpdateRateLimitsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  siteId: string;

  @IsInt()
  @Min(0)
  @Max(1000)
  maxAppsPerDay: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  cooldownMinutes?: number;
}

export class CooldownDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  siteId: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  durationMinutes?: number;
}
