import { ApiProperty, OmitType } from '@nestjs/swagger';
import { CompanyPostingDto } from '../../job-sites/dto/job-sites.dto';
import { JobLeadDto } from '../../job-leads/dto/job-lead.dto';
import { LinkedInRunDto } from './extension.dto';

export class LinkCodeDto {
  code: string;
  expiresInSeconds: number;
}

export class ExtensionDeviceDto {
  id: string;
  name: string;
  lastSeenAt: Date | null;
  createdAt: Date;
  /** connected | signed_in | signed_out, or null while LinkedIn is not connected in this browser. */
  linkedinState: string | null;
  linkedinCheckedAt: Date | null;
}

export class SavedAnswersDto {
  saved!: number;
}

export class OkDto {
  ok: boolean;
}

/** The user's own rules, checked in the browser against the job page they have open. */
export class EasyApplyRulesDto {
  excludeKeywords: string[];
  includeKeywords: string[];
  maxYearsRequired: number | null;
  graduationYears: number[];
}

export class LinkedInLastRunDto extends LinkedInRunDto {
  at: string;
}

export class EasyApplyStatusDto {
  /** false when an admin has stopped Easy Apply for everyone. */
  available: boolean;
  enabled: boolean;
  allowed: boolean;
  /** ok | stopped_for_everyone | off | held | daily_limit | too_soon */
  code: string;
  /** Plain words for the user; empty when allowed. */
  reason: string;
  nextAllowedAt: Date | null;
  startedToday: number;
  dailyLimit: number;
  /** The user allowed the extension to open jobs and press Submit by itself. */
  auto: boolean;
  /** It may open the next job right now: allowed, inside the user's hours, and autopilot is not paused. */
  autoNow: boolean;
  /** A job it stopped at whose questions the user has answered since: that one first. */
  retryUrl: string | null;
  /** What the extension did the last time it worked by itself. */
  lastRun: LinkedInLastRunDto | null;
  /** null: the user turned "only jobs that fit" off. */
  rules: EasyApplyRulesDto | null;
}

export class EasyApplyStateDto extends OmitType(EasyApplyStatusDto, ['rules']) {}

export class LinkedInDiscoverJobDto extends JobLeadDto {
  matchesRole: boolean;
  /** The same role on the company's own job board, where the app can apply by itself. */
  companyPosting: CompanyPostingDto | null;
}

export class LinkedInDiscoverDto {
  /** LinkedIn's own search for the user's roles and place: last 24 hours, Easy Apply only. The user opens it. */
  searchUrl: string;
  /** Where Easy Apply is turned on, with its warning. */
  setupUrl: string;
  easyApply: EasyApplyStateDto;
  /** Best first. Jobs already applied to, and jobs the user's rules leave out, are not in it. */
  jobs: LinkedInDiscoverJobDto[];
  /** Jobs abroad left out because nothing shows the employer sponsors a visa. */
  withoutVisa: number;
}

export class LinkedInProfileDto {
  skills: string[];
  roles: string[];
  years: number | null;
}

export class LinkedInJobFactsDto {
  /** The user's own skills and roles, for their own extension. Null without a resume or wanted roles. */
  profile: LinkedInProfileDto | null;
  home: string[];
  /** From the alert email, when the job came with one, else from the place the search results show. */
  countries: string[];
  sponsorCountries: string[];
  /** The job is on a company job board where the app can apply by itself. */
  canApply: boolean;
  /** Companies the user applied to too recently for another application, so "Fill next job" passes them by. */
  recentCompanies: string[];
  /** The user keeps this company out, such as their employer. */
  excluded: boolean;
}

export class LinkedInKeptDto {
  /** null: the user already has this job. */
  applicationId: string | null;
}

export class EasyApplyStartedDto {
  applicationId: string;
}

export class EasyApplySwitchDto {
  enabled: boolean;
  updatedAt: Date | null;
}

export class PageStartedDto {
  applicationId: string;
  /** Whether the extension may press the site's Submit button when the user asks for it. */
  maySubmit: boolean;
  /** Plain words on why it only fills here; null when it may submit. */
  fillOnlyReason: string | null;
}

export class ReachPersonDto {
  name: string;
  profileUrl: string;
}
export class ReachOrRequestDto {
  skip: string[];
}
export class ReachTaskDto {
  @ApiProperty({ enum: ['request', 'message'] })
  kind: 'request' | 'message';
  applicationId: string;
  company: string;
  searchUrl: string;
  /** People written to before. */
  skip: string[];
  /** Someone the user knows there: searchUrl is their profile. */
  person?: ReachPersonDto;
  /** When nobody the user knows works there, a request to someone else may go out, except to these people. */
  orRequest?: ReachOrRequestDto;
}
export class ReachNextDto {
  task: ReachTaskDto | null;
}
export class ReachClaimedDto {
  id: string;
  text: string;
}
export class ReachedPersonDto {
  id: string;
  kind: string;
  /** sent | unconfirmed */
  state: string;
  name: string;
  profileUrl: string;
  createdAt: Date;
  jobTitle: string;
  company: string;
}
export class ReachStatusDto {
  /** The extension may send connection requests and referral messages by itself. */
  enabled: boolean;
  requestsToday: number;
  messagesToday: number;
  requestLimit: number;
  messageLimit: number;
  recent: ReachedPersonDto[];
}

export class AnalyzePageResponseDto {
  platform: string;
  @ApiProperty({ enum: ['login', 'signup', 'form', 'review', 'confirmation', 'error', 'job_list', 'job_detail', 'blocker', 'unknown'] })
  pageType: 'login' | 'signup' | 'form' | 'review' | 'confirmation' | 'error' | 'job_list' | 'job_detail' | 'blocker' | 'unknown';
  @ApiProperty({ enum: ['fill_form', 'click_apply', 'submit_ready', 'click_next', 'close_modal', 'advance_next', 'login', 'signup', 'ask_user', 'complete', 'wait'] })
  recommendedAction: 'fill_form' | 'click_apply' | 'submit_ready' | 'click_next' | 'close_modal' | 'advance_next' | 'login' | 'signup' | 'ask_user' | 'complete' | 'wait';
  actionText: string | null;
  @ApiProperty({ enum: ['captcha', 'warning', 'login_wall'], nullable: true })
  blocker: 'captcha' | 'warning' | 'login_wall' | null;
  @ApiProperty({ enum: ['deterministic', 'llm'] })
  mode: 'deterministic' | 'llm';
  reasoning: string;
}
