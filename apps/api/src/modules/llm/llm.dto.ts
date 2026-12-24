import { Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Max, Min, ValidateNested,
} from 'class-validator';

export class RouteEntryDto {
  @IsString() provider!: string;
  @IsString() model!: string;
}

export class AnthropicSettingsDto {
  @IsOptional() @IsBoolean() serverFallback?: boolean;
  @IsOptional() @IsObject() effort?: Record<string, 'low' | 'medium' | 'high' | 'xhigh' | 'max'>;
}

export class UpdateRoutingDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => RouteEntryDto)
  default!: RouteEntryDto[];

  @IsOptional() @IsObject()
  tasks?: Record<string, RouteEntryDto[]>;

  @IsOptional() @ValidateNested() @Type(() => AnthropicSettingsDto)
  anthropic?: AnthropicSettingsDto;

  @IsOptional() @IsInt() @Min(1000) @Max(600000)
  timeoutMs?: number;
}

export class TestModelDto {
  @IsString() provider!: string;
  @IsString() model!: string;
}

