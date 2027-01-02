import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';
import { JobRemoteDto, JobVisaDto } from '../../jobs/dto/jobs-response.dto';

export class ApplicationCompanyDto extends CompanyRefDto {
  domain: string | null;
}

export class ApplicationJobDto {
  id: string;
  title: string;
  url: string;
  location: string | null;
  platform: string;
  postedAt: Date | null;
  /** Full posting text (plain text). */
  description: string;
  /** Requirement bullet points. */
  @ApiProperty({ type: [String] })
  requirements: string[];
  salary: string | null;
  jobType: string | null;
  company: ApplicationCompanyDto;
  /** Left out of live updates, as is remote. */
  @ApiPropertyOptional({ type: JobVisaDto, nullable: true })
  visa?: JobVisaDto | null;
  @ApiPropertyOptional({ type: JobRemoteDto, nullable: true })
  remote?: JobRemoteDto | null;
}

export class ApplicationResumeDto {
  id: string;
  name: string;
  /** master or tailored. */
  type: string;
  atsScore: number | null;
}

export class TimelineEntryDto {
  id: string;
  applicationId: string;
  status: string;
  details: string | null;
  automated: boolean;
  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export class ApplicationDto {
  id: string;
  jobId: string;
  resumeId: string | null;
  status: string;
  matchScore: number | null;
  /** One-line, user-facing reason for the match score. */
  matchReason: string | null;
  /** How the score was made: ai, similarity or rules. */
  matchSource: string;
  stateMachineState: string;
  notes: string | null;
  appliedAt: Date | null;
  retryCount: number;
  nextRetryAt: Date | null;
  lastError: string | null;
  /** Set when the final submit click was recorded: the application may already have gone through. */
  submitAttemptedAt: Date | null;
  /** Set when the extension started a LinkedIn Easy Apply form for it. */
  easyApplyStartedAt: Date | null;
  /** Set when the user removed the application. */
  archivedAt: Date | null;
  /** Inbox questions/approvals still waiting on the user for this application. */
  openInboxItems: number;
  createdAt: Date;
  updatedAt: Date;
  job: ApplicationJobDto;
  @ApiPropertyOptional({ type: () => ApplicationResumeDto, nullable: true })
  resume: ApplicationResumeDto | null;
  /** Only present on GET applications/:id (newest first). */
  @ApiPropertyOptional({ type: () => [TimelineEntryDto] })
  timeline?: TimelineEntryDto[];
}

export class ApplicationStatsDto {
  applied: number;
  inProgress: number;
  /** Waiting for the user. */
  needsInput: number;
  /** Submit was pressed and the site never confirmed it. */
  unconfirmed: number;
  inReview: number;
  interviews: number;
  offers: number;
  todayApplied: number;
  queueSize: number;
}

export class ApplicationScreenshotDto {
  key: string;
  takenAt: Date;
  /** Short-lived download link. */
  url: string;
}

export class TailorResultDto {
  tailored: boolean;
  resumeId: string | null;
  atsScore: number | null;
  /** Set when the tailored resume needed a repair pass. */
  repairNote: string | null;
  /** Plain-English summary, same text as the timeline entry. */
  note: string;
}
