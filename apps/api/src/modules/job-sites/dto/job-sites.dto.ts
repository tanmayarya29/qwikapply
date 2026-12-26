import { ApiProperty } from '@nestjs/swagger';
import { ALERT_ONLY_SITES, type AlertOnlySite } from '../../job-leads/alert-email';
import { LEAD_VISA } from '../../job-leads/lead-visa';

/** The same role on the company's own job board, where the app may apply. */
export class CompanyPostingDto {
  title: string;
  location: string | null;
  url: string;
}

export class JobSiteLeadDto {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  /** The job's page, or the alert email in the user's Gmail where the site allows no links into it. */
  url: string;
  opensEmail: boolean;
  skills: string[];
  emailedAt: Date;
  matchesRole: boolean;
  /** may_sponsor: an official sponsor list names the employer. unknown: abroad, and no list does. Null: we don't know where the job is. */
  @ApiProperty({ enum: LEAD_VISA, nullable: true })
  visa: string | null;
  companyPosting: CompanyPostingDto | null;
}

export class JobSiteDto {
  @ApiProperty({ enum: ALERT_ONLY_SITES })
  site: AlertOnlySite;
  /** Best fit first; jobs already applied to are left out. */
  jobs: JobSiteLeadDto[];
}

export class JobSitesDto {
  /** Whether a mailbox is connected to read alert emails from. */
  mailConnected: boolean;
  @ApiProperty({ type: () => JobSiteDto, isArray: true })
  sites: JobSiteDto[];
}

export class LeadApplicationDto {
  applicationId: string;
}
