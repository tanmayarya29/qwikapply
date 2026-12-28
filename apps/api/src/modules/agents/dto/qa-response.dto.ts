import { ApiProperty } from '@nestjs/swagger';

export class QAEntryDto {
  id: string;
  userId: string;
  question: string;
  answer: string;
  category: string;
  /** user (you typed it), ai, resume, or pending_review (needs your check). */
  source: string;
  /** Says too little for what is asked, so no form uses it until it is longer. */
  tooShort: boolean;
  usageCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class DeletedDto {
  deleted: boolean;
}

export class SwarmLaneDto {
  id: string;
  name: string;
  agent: string;
  mode: string;
  @ApiProperty({ enum: ['active', 'paused', 'held', 'idle'] })
  state: 'active' | 'paused' | 'held' | 'idle';
  queued: number;
  completedToday: number;
  detail: string;
}

export class ClassifyEmailResponseDto {
  @ApiProperty({ enum: ['offer', 'interview', 'assessment', 'rejection', 'confirmation', 'security_code', 'other'] })
  outcome: 'offer' | 'interview' | 'assessment' | 'rejection' | 'confirmation' | 'security_code' | 'other';
  confidence: number;
  suggestedAppStatus: string | null;
  @ApiProperty({ enum: ['deterministic', 'llm'] })
  mode: 'deterministic' | 'llm';
  reasoning: string;
}
