import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export class FollowCompanyDto {
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  careersUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  companyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  companyName?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  keywords?: string[];
}
