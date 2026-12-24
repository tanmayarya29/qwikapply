import { ApiExtraModels, ApiProperty, ApiPropertyOptional, getSchemaPath } from '@nestjs/swagger';
import { RouteEntryDto } from '../llm.dto';

export class AiModelDto {
  id: string;
  name: string;
  provider: string;
  description?: string;
  /** True for embedding models (not usable for text generation). */
  embedding?: boolean;
  isConfigured: boolean;
  inCooldown?: boolean;
  cooldownRemainingMs?: number;
}

export class AiProviderModelsDto {
  provider: string;
  isConfigured: boolean;
  models: AiModelDto[];
}

export class AiAnthropicSettingsDto {
  serverFallback: boolean;
  /** Per-task reasoning effort (low, medium, high, xhigh, max). */
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' } })
  effort?: Record<string, string>;
}

@ApiExtraModels(RouteEntryDto)
export class AiRoutingDto {
  @ApiProperty({ type: () => [RouteEntryDto] })
  default: RouteEntryDto[];

  /** Per-task routes; a task without an entry uses `default`. */
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { $ref: getSchemaPath(RouteEntryDto) } },
  })
  tasks: Record<string, RouteEntryDto[]>;

  anthropic: AiAnthropicSettingsDto;
  timeoutMs: number;
}

export class AiTestOkDto {
  @ApiProperty({ type: Boolean, enum: [true] })
  ok: true;
  latencyMs: number;
  text: string;
}

export class AiTestFailedDto {
  @ApiProperty({ type: Boolean, enum: [false] })
  ok: false;
  latencyMs: number;
  error: string;
}
