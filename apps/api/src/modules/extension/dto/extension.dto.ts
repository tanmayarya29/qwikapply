import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const FIELD_TYPES = ['text', 'textarea', 'select', 'radio', 'checkbox', 'file', 'email', 'tel', 'url', 'number', 'date'] as const;

export const TASK_OUTCOMES = ['submitted', 'abandoned'] as const;

export class CreateDeviceDto {
  @IsString() @Length(4, 32) code!: string;
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  /** The user must explicitly consent to the extension acting on their behalf. Raw value kept (no implicit conversion). */
  @Transform(({ obj }) => obj.consent)
  @Equals(true, { message: 'Consent is required to link the extension' })
  consent!: boolean;
}

export const LINKEDIN_STATES = ['connected', 'signed_in', 'signed_out', 'off'] as const;

/** Only whether the user is signed in to LinkedIn in this browser. Nothing from LinkedIn itself. */
export class LinkedInStateDto {
  @IsIn(LINKEDIN_STATES) state!: (typeof LINKEDIN_STATES)[number];
}

export class AnswerFieldDto {
  @IsString() @MaxLength(300) key!: string;
  @IsString() @MaxLength(1000) label!: string;
  @IsIn(FIELD_TYPES as unknown as string[]) fieldType!: (typeof FIELD_TYPES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) @MaxLength(300, { each: true }) options?: string[];
  @IsBoolean() required!: boolean;
  /** Takes several of its options; the answer has one per line. */
  @IsOptional() @IsBoolean() multiple?: boolean;
}

export class AnswersRequestDto {
  @IsString() @MaxLength(2048) url!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AnswerFieldDto) fields!: AnswerFieldDto[];
  /** The application the form was opened for; its page can have another address than the job. */
  @IsOptional() @IsString() @MaxLength(64) applicationId?: string;
  /** The user started their waiting checks, so the form is filled and sent as autopilot would. */
  @IsOptional() @IsBoolean() round?: boolean;
}

export class NewAnswerDto {
  @IsString() @MaxLength(300) key!: string;
  @IsString() @MaxLength(1000) question!: string;
  @IsString() @MaxLength(2000) answer!: string;
}

export class SaveAnswersDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => NewAnswerDto) answers!: NewAnswerDto[];
}

export class TaskResultDto {
  @IsIn(TASK_OUTCOMES as unknown as string[]) outcome!: (typeof TASK_OUTCOMES)[number];
  @IsOptional() @IsString() @MaxLength(2048) pageUrl?: string;
}

export class SaveJobDto {
  @IsUrl({ require_tld: false }) @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
}

export class EasyApplyStartDto {
  /** The LinkedIn job page the user has open. */
  @IsUrl() @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
}

/** The LinkedIn job page the user has open. Its description is not sent. */
export class LinkedInJobDto {
  @IsUrl() @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
  /** Where the page's Apply button leads, when that is the company's own site. */
  @IsOptional() @IsUrl() @MaxLength(2048) applyUrl?: string;
  /** As the search results show it, such as "Pune (Hybrid)". */
  @IsOptional() @IsString() @MaxLength(200) location?: string;
}

export class EasyApplyStatusQueryDto {
  /** The LinkedIn job page the user has open: carrying on with a form is not held up by its own start. */
  @IsOptional() @IsUrl() @MaxLength(2048) url?: string;
}

export class LinkedInCompanyApplyDto {
  @IsUrl() @MaxLength(2048) url!: string;
  @IsUrl() @MaxLength(2048) applyUrl!: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
  /** Nobody pressed anything: the extension came to this job by itself. */
  @IsOptional() @IsBoolean() auto?: boolean;
}

/** A job that fits, whose form is on a company site where only the user may press Submit. No description is sent. */
export class LinkedInKeepDto {
  @IsUrl() @MaxLength(2048) url!: string;
  @IsUrl() @MaxLength(2048) applyUrl!: string;
  @IsString() @IsNotEmpty() @MaxLength(300) title!: string;
  @IsString() @IsNotEmpty() @MaxLength(200) company!: string;
  @IsOptional() @IsString() @MaxLength(200) location?: string;
  /** Worked out in the browser, against the user's own skills. */
  @IsInt() @Min(0) @Max(100) score!: number;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export const EASY_APPLY_OUTCOMES = ['ready', 'submitted', 'stopped'] as const;
export const EASY_APPLY_STOPS = [
  'captcha', 'warning', 'login_wall', 'question_unanswered', 'resume_unavailable', 'resume_upload_failed', 'form_changed', 'closed', 'unconfirmed', 'error',
] as const;

export class EasyApplyResultDto {
  /** ready: the form is filled and waits for the user to press Submit. */
  @IsIn(EASY_APPLY_OUTCOMES as unknown as string[]) outcome!: (typeof EASY_APPLY_OUTCOMES)[number];
  @IsOptional() @IsIn(EASY_APPLY_STOPS as unknown as string[]) reason?: (typeof EASY_APPLY_STOPS)[number];
  /** What the form asks and nobody has answered yet. Sent when the extension works by itself, so the Inbox can ask. */
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => AnswerFieldDto) questions?: AnswerFieldDto[];
}

/** LinkedIn stepped in while the extension worked by itself, outside a form. */
export class LinkedInHoldDto {
  @IsIn(['captcha', 'warning']) reason!: 'captcha' | 'warning';
}

export class LinkedInRunJobDto {
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
  /** What came of it, in words for the user. */
  @IsString() @MaxLength(300) why!: string;
}

export class LinkedInRunDto {
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => LinkedInRunJobDto) jobs!: LinkedInRunJobDto[];
  /** How it ended, when no job says so. */
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class EasyApplySettingDto {
  @IsBoolean() enabled!: boolean;
  /** Must be true when switching on: the user has read that LinkedIn bans this and may restrict or close the account. */
  @IsOptional() @IsBoolean() acceptRisk?: boolean;
}

export class FeatureSwitchDto {
  @IsBoolean() enabled!: boolean;
}

export class PageStartDto {
  /** The application page the user has open. */
  @IsUrl({ require_tld: false }) @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
}

export class PageSubmitDto {
  @IsUrl({ require_tld: false }) @MaxLength(2048) url!: string;
  @IsOptional() @IsBoolean() round?: boolean;
}

export const PAGE_OUTCOMES = ['submitted', 'not_sent', 'unconfirmed'] as const;

export class PageResultDto {
  /** not_sent: the site rejected the form, nothing went out. unconfirmed: Submit was pressed and no confirmation showed. */
  @IsIn(PAGE_OUTCOMES as unknown as string[]) outcome!: (typeof PAGE_OUTCOMES)[number];
  @IsOptional() @IsString() @MaxLength(2048) pageUrl?: string;
}

export const CHECK_VENDORS = ['hcaptcha', 'recaptcha', 'turnstile', 'other'] as const;
/** A human check the user met while sending a form: how long it was open, never what they answered. */
export class PageCheckDto {
  @IsIn(CHECK_VENDORS as unknown as string[]) vendor!: (typeof CHECK_VENDORS)[number];
  @IsIn(['shown', 'closed', 'left']) state!: 'shown' | 'closed' | 'left';
  @IsInt() @Min(0) @Max(86_400) seconds!: number;
}

export const REACH_KINDS = ['request', 'message'] as const;
/** The person LinkedIn's search shows, whom the extension is about to write to. */
export class ReachClaimDto {
  @IsIn(REACH_KINDS) kind!: (typeof REACH_KINDS)[number];
  @IsString() @MaxLength(64) applicationId!: string;
  @Matches(/^https:\/\/www\.linkedin\.com\/in\/[^/?#\s]{1,200}\/$/) profileUrl!: string;
  @IsString() @Length(1, 120) name!: string;
}
export class ReachNoneDto {
  /** any: the search was for both kinds. */
  @IsIn([...REACH_KINDS, 'any']) kind!: (typeof REACH_KINDS)[number] | 'any';
  @IsString() @MaxLength(64) applicationId!: string;
}
export class ReachResultDto {
  /** skipped: nothing was sent. unconfirmed: Send was pressed, but LinkedIn did not show that it went. */
  @IsIn(['sent', 'unconfirmed', 'skipped']) outcome!: 'sent' | 'unconfirmed' | 'skipped';
}

export class AnalyzeSnapshotFieldDto {
  @IsString() @MaxLength(300) label!: string;
  @IsString() @MaxLength(40) fieldType!: string;
  @IsBoolean() required!: boolean;
  @IsOptional() @IsBoolean() hasValue?: boolean;
}

/** Compact, password-free DOM snapshot sent by the Chrome extension for unified page analysis. */
export class AnalyzePageDto {
  @IsString() @MaxLength(2048) url!: string;
  @IsOptional() @IsString() @MaxLength(300) title?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(300, { each: true }) headings?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) @MaxLength(160, { each: true }) buttons?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(300, { each: true }) alerts?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AnalyzeSnapshotFieldDto) fields?: AnalyzeSnapshotFieldDto[];
  @IsOptional() @IsBoolean() hasPasswordInput?: boolean;
  @IsOptional() @IsBoolean() hasModal?: boolean;
  @IsOptional() @IsBoolean() hasCaptchaFrame?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(500) jobCardCount?: number;
}
