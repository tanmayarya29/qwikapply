import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import { RouteEntryDto } from '../llm/llm.dto';
import { CONNECTIONS, ConnectionId, KINDS, MAX_CLAUDE_CAP, WorkKind } from '../llm/own-models';

export class SaveOwnAiDto {
  /** Connections to switch on or off, e.g. { "ollama": true }. */
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'boolean' } })
  @IsOptional() @IsObject()
  on?: Partial<Record<ConnectionId, boolean>>;

  /** One kind of work gets this order. An empty list goes back to the usual one. */
  @ApiPropertyOptional({ enum: KINDS })
  @IsOptional() @IsIn(KINDS)
  kind?: WorkKind;

  @ApiPropertyOptional({ type: () => [RouteEntryDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RouteEntryDto)
  chain?: RouteEntryDto[];

  @ApiPropertyOptional()
  @IsOptional() @IsInt() @Min(1) @Max(MAX_CLAUDE_CAP)
  claudeDailyCap?: number;
}

export class TryModelDto {
  @ApiProperty({ enum: CONNECTIONS }) @IsIn(CONNECTIONS) provider: ConnectionId;
  @ApiProperty() @IsString() model: string;
}

export class OwnAiModelDto {
  id: string;
  name: string;
  /** Used up until then. */
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  restingUntil: string | null;
}

export class OwnAiConnectionDto {
  @ApiProperty({ enum: CONNECTIONS }) id: ConnectionId;
  on: boolean;
  /** Whether it can be used right now, apart from being switched on. */
  ready: boolean;
  /** What is missing when it is not ready. */
  @ApiProperty({ type: String, nullable: true }) problem: string | null;
  /** Needs a key of the user's own. */
  needsKey: boolean;
  /** The last four characters of the saved key. */
  @ApiProperty({ type: String, nullable: true }) keyHint: string | null;
  models: OwnAiModelDto[];
}

export class OwnAiWorkDto {
  @ApiProperty({ enum: KINDS }) kind: WorkKind;
  chain: RouteEntryDto[];
  /** False while the usual order is used. */
  custom: boolean;
}

export class ScoreComparisonDto {
  @ApiProperty({ enum: ['running', 'done', 'failed'] }) state: 'running' | 'done' | 'failed';
  provider: string;
  model: string;
  /** Why it failed. */
  problem?: string;
  jobs?: number;
  scored?: number;
  passes?: number;
  averageGap?: number;
  sameSide?: number;
  tooKind?: number;
  secondsPerJob?: number;
}

export class OwnAiDto {
  /** False for everyone but the owner of the computer the app runs on; the lists are empty then. */
  available: boolean;
  connections: OwnAiConnectionDto[];
  work: OwnAiWorkDto[];
  claudeDailyCap: number;
  claudeUsedToday: number;
  @ApiProperty({ type: () => ScoreComparisonDto, nullable: true }) comparison: ScoreComparisonDto | null;
}
