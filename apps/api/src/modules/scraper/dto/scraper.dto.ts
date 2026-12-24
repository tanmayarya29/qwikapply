import {
  ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUrl, Max, MaxLength, Min,
} from 'class-validator';

export class CreateMonitorDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  companyId: string;

  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  careerUrl: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  keywords: string[];

  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;
}

export class UpdateMonitorDto {
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  careerUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  keywords?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(20)
  frequency?: string;

  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ScrapeUrlDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  url: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  keywords?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxPages?: number;
}
