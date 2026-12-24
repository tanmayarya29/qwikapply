import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';
import { INBOX_KINDS, INBOX_STATUSES } from './inbox.dto';

export class InboxQuestionLinkDto {
  text: string;
  url: string;
}

export class InboxQuestionDto {
  key: string;
  label: string;
  fieldType: string;
  options?: string[];
  required: boolean;
  /** Signs / agrees to something (NDA, e-signature): answered per application only, never reused. */
  signature?: boolean;
  /** The field's help text (e.g. the NDA text), as plain text. */
  description?: string;
  links?: InboxQuestionLinkDto[];
}

export class InboxPreviewRowDto {
  label: string;
  value: string;
  required: boolean;
}

/** Kind-specific data; which fields are present depends on the item kind. */
export class InboxPayloadDto {
  questions?: InboxQuestionDto[];
  preview?: InboxPreviewRowDto[];
  @ApiPropertyOptional({ type: Number, nullable: true })
  matchScore?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  matchReason?: string | null;
  message?: string;
  reason?: string;
  url?: string;
}

export class InboxJobDto {
  id: string;
  title: string;
  url: string;
  platform: string;
  location: string | null;
  company: CompanyRefDto;
}

export class InboxApplicationDto {
  id: string;
  status: string;
  matchScore: number | null;
  matchReason: string | null;
  job: InboxJobDto;
}

/** An inbox row without its application (as returned by answer and dismiss). */
export class InboxItemRecordDto {
  id: string;
  applicationId: string | null;
  @ApiProperty({ enum: INBOX_KINDS })
  kind: (typeof INBOX_KINDS)[number];
  @ApiProperty({ enum: INBOX_STATUSES })
  status: (typeof INBOX_STATUSES)[number];
  title: string;
  payload: InboxPayloadDto;
  priority: number;
  createdAt: Date;
  resolvedAt: Date | null;
}

export class InboxItemDto extends InboxItemRecordDto {
  application: InboxApplicationDto | null;
}

export class InboxPageDto {
  items: InboxItemDto[];
  nextCursor: string | null;
}

export class InboxCountsDto {
  total: number;
  /** Open items per kind (question, approval, login, captcha, info). */
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  byKind: Record<string, number>;
}

export class InboxAnswerResultDto {
  item: InboxItemRecordDto;
  /** Applications that are now unblocked and will be re-queued. */
  resolvedApplicationIds: string[];
}
