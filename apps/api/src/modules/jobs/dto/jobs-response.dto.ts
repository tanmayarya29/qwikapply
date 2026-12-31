import { ApiProperty } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';

/** Whether the employer may sponsor a visa. Only for jobs outside the user's own country. */
export class JobVisaDto {
  /**
   * offered, relocation and unlikely are what the post says. likely comes from an official list, not from the post.
   * unknown: abroad, and neither says anything. no_country: we don't know which country the job is in.
   */
  @ApiProperty({ enum: ['offered', 'relocation', 'unlikely', 'likely', 'unknown', 'no_country'] })
  status: 'offered' | 'relocation' | 'unlikely' | 'likely' | 'unknown' | 'no_country';
  /** The employer's own words, when the post says something. */
  quote: string | null;
  /** The name on the official list, which can belong to another firm with the same name. */
  employer: string | null;
  source: string | null;
  sourceUrl: string | null;
}

export class JobRemoteDto {
  /** null: the post does not say, or the user's country is not on their profile. */
  openToYou: boolean | null;
  /** Where people may work from; "Worldwide" for anywhere. Empty when not stated. */
  @ApiProperty({ type: [String] })
  places: string[];
}

export class FeedJobDto {
  id: string;
  title: string;
  url: string;
  location: string | null;
  platform: string;
  postedAt: Date | null;
  /** Full posting text (plain text). */
  description: string;
  @ApiProperty({ type: [String] })
  requirements: string[];
  salary: string | null;
  jobType: string | null;
  company: CompanyRefDto;
  /** The user's own country, when the job is there. Its location line can name many places. */
  homeCountry: string | null;
  @ApiProperty({ type: JobVisaDto, nullable: true })
  visa: JobVisaDto | null;
  @ApiProperty({ type: JobRemoteDto, nullable: true })
  remote: JobRemoteDto | null;
}

export class FeedItemDto {
  /** Application id. */
  id: string;
  status: string;
  matchScore: number | null;
  matchReason: string | null;
  /** How the score was made: ai, similarity or rules. */
  matchSource: string;
  createdAt: Date;
  job: FeedJobDto;
}

export class FeedPageDto {
  items: FeedItemDto[];
  /** Pass as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

export class SkipResultDto {
  id: string;
  status: string;
}

export class ApplyQueuedDto {
  jobId: string;
  platform: string;
}

export class LeftOutDto {
  applicationId: string;
  @ApiProperty({ enum: ['same_job', 'company', 'visa', 'country'] })
  reason: 'same_job' | 'company' | 'visa' | 'country';
  /** One plain sentence for the user. */
  message: string;
}

export class ApplyManyDto {
  started: number;
  leftOut: LeftOutDto[];
  /** Already running, sent or removed in the meantime. */
  failed: number;
}

export class JobFreshnessDto {
  /** When we last finished reading company job boards; null if that has not finished yet. */
  lastCheckedAt: Date | null;
  checking: boolean;
  /** Matches the company posted in the last 24 hours. */
  newToday: number;
}

export class JobSourceSummaryDto {
  platform: string;
  @ApiProperty({ enum: ['ats', 'feed', 'extension', 'connector'] })
  kind: 'ats' | 'feed' | 'extension' | 'connector';
  total: number;
  active: number;
  @ApiProperty({ type: Date, nullable: true })
  lastSyncedAt: Date | null;
}
