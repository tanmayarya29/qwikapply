import { ApiProperty } from '@nestjs/swagger';

export class AuditEntryDto {
  id: string;
  userId: string | null;
  /** Who did it: a user id, "system", or "admin:<id>". */
  actor: string;
  action: string;
  target: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true })
  meta: Record<string, unknown>;
  ip: string | null;
  createdAt: Date;
  /** Email of the acting user, when the actor is a user (resolved at read time). */
  actorEmail: string | null;
  /** Email of the target user, when the target is a user id (resolved at read time). */
  targetEmail: string | null;
}
