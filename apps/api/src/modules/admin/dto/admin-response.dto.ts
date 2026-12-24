import { ApiProperty } from '@nestjs/swagger';

export class AdminUsersStatsDto {
  total: number;
  activeLast7d: number;
  /** Users per plan (free, pro, team). */
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  byPlan: Record<string, number>;
}

export class AdminDayDto {
  /** UTC day, YYYY-MM-DD. */
  date: string;
  submitted: number;
  failed: number;
  needsInput: number;
}

export class AdminApplicationsStatsDto {
  today: number;
  last7d: AdminDayDto[];
}

export class AdminQueueDto {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export class AdminLlmTotalsDto {
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
}

export class AdminLlmModelDto {
  provider: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
  /** False when no price is known for the model (cost is then 0). */
  priced: boolean;
}

export class AdminLlmStatsDto {
  last24h: AdminLlmTotalsDto;
  byModel: AdminLlmModelDto[];
}

export class AdminOverviewDto {
  users: AdminUsersStatsDto;
  applications: AdminApplicationsStatsDto;
  queues: AdminQueueDto[];
  llm: AdminLlmStatsDto;
}

export class AdminUserDto {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  plan: string;
  createdAt: Date;
  applicationsCount: number;
  suspended: boolean;
}

export class AdminUsersPageDto {
  items: AdminUserDto[];
  total: number;
}

export class AdminUpdateUserResultDto {
  id: string;
  email: string;
  role: 'user' | 'admin';
  suspended: boolean;
}
