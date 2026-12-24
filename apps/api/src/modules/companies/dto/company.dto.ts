import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDate, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, ValidateIf,
} from 'class-validator';

export class CreateCompanyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(253)
  domain?: string;
}

export class UpdateCompanyDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(253) domain?: string;
  @IsOptional() @IsString() @MaxLength(2000) logoUrl?: string;
  @IsOptional() @IsString() @MaxLength(100) industry?: string;
  @IsOptional() @IsString() @MaxLength(50) size?: string;
  @IsOptional() @IsInt() employeeCount?: number;
  @IsOptional() @IsInt() foundedYear?: number;
  @IsOptional() @IsString() @MaxLength(200) headquarters?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsInt() stabilityScore?: number;
  @IsOptional() @IsBoolean() recentLayoffs?: boolean;
  @IsOptional() @IsInt() layoffCount?: number;
  @IsOptional() @Type(() => Date) @IsDate() layoffDate?: Date;
  @IsOptional() @IsString() @MaxLength(50) hiringTrend?: string;
  @IsOptional() @IsString() @MaxLength(50) fundingStage?: string;
  @IsOptional() @IsNumber() totalFunding?: number;
  @IsOptional() @IsString() @MaxLength(20) stockTicker?: string;
  @IsOptional() @IsNumber() stockPrice?: number;
  @IsOptional() @IsNumber() stockChange30d?: number;
  @IsOptional() @IsNumber() glassdoorRating?: number;
  @IsOptional() @IsString() @MaxLength(2000) glassdoorUrl?: string;
  @IsOptional() @IsString() @MaxLength(2000) careerPageUrl?: string;
}

export class BulkDeleteCompaniesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids: string[];
}

export class SetAtsDto {
  /** greenhouse | lever | ashby | smartrecruiters | workable, or null to clear */
  @ValidateIf((o) => o.atsProvider !== null)
  @IsString()
  @MaxLength(50)
  atsProvider: string | null;

  @ValidateIf((o) => o.atsBoardToken !== null)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  atsBoardToken: string | null;
}
