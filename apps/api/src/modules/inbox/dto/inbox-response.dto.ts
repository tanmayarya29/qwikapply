import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';
import { JobRemoteDto, JobVisaDto } from '../../jobs/dto/jobs-response.dto';
import { INBOX_KINDS, INBOX_STATUSES } from './inbox.dto';

export class InboxQuestionLinkDto {
  text: string;
  url: string;
}

export class InboxTermsDto {
  id: string;
  company: string;
  /** The form also takes a no. Otherwise a no ends the application. */
  refusable: boolean;
}

export class InboxQuestionDto {
  key: string;
  label: string;
  fieldType: string;
  options?: string[];
  /** Takes several of its options: the answer has one per line. */
  multiple?: boolean;
  /** The most options the form takes. */
  max?: number;
  required: boolean;
  /** The field's help text, as plain text. */
  description?: string;
  links?: InboxQuestionLinkDto[];
  /** Work permit, legal or personal: the answer is kept encrypted, apart from other saved answers. */
  personal?: boolean;
  /** For a work permit question: the country it is about. */
  @ApiPropertyOptional({ type: String, nullable: true })
  country?: string | null;
  /** An employer's own terms, answered for this text at this employer only. */
  terms?: InboxTermsDto;
  /** An answer AI wrote from the resume, for the user to check. */
  draft?: string;
  /** What the user said before, when it was too short to use. */
  tooShort?: string;
}

export class InboxQuestionJobDto {
  applicationId: string;
  title: string;
  company: string;
}

/** One question and every waiting application that asks it. */
export class InboxQuestionGroupDto {
  id: string;
  question: InboxQuestionDto;
  jobs: InboxQuestionJobDto[];
  /** Similarity percentage (0-100) across grouped wording variants, when more than one phrasing was merged. */
  @ApiPropertyOptional({ type: Number })
  matchScore?: number;
  /** Distinct wording variants merged into this group (present only when > 1). */
  @ApiPropertyOptional({ type: [String] })
  variants?: string[];
}

export class InboxQuestionsAnsweredDto {
  saved: number;
  resolvedApplicationIds: string[];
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
  /** Questions on the form that only the user may answer. */
  onlyYou?: string[];
}

export class InboxJobDto {
  id: string;
  title: string;
  url: string;
  platform: string;
  location: string | null;
  company: CompanyRefDto;
  @ApiProperty({ type: JobVisaDto, nullable: true })
  visa: JobVisaDto | null;
  @ApiProperty({ type: JobRemoteDto, nullable: true })
  remote: JobRemoteDto | null;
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
