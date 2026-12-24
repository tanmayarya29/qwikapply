import { ApiProperty } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';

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

export class JobFreshnessDto {
  /** When we last finished reading company job boards; null if that has not finished yet. */
  lastCheckedAt: Date | null;
  checking: boolean;
  /** Matches the company posted in the last 24 hours. */
  newToday: number;
}
