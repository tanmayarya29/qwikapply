import type { AccountRequest, VaultRequest } from '../vault/messages';
import type { SiteRequest } from './sites';

export type FieldType =
  | 'text' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file'
  | 'email' | 'tel' | 'url' | 'number' | 'date';

/** What the API's POST /extension/answers accepts per field. */
export interface FieldDescriptor {
  key: string;
  label: string;
  fieldType: FieldType;
  options?: string[];
  required: boolean;
  /** Takes several of its options; the answer has one per line. */
  multiple?: boolean;
}

export interface AnswerResult {
  key: string;
  value: string | null;
  source: string | null;
  /** Visa, legal, demographic, signature and terms questions: never filled, always the user's. */
  userOnly?: boolean;
}

export interface Task {
  applicationId: string;
  jobTitle: string;
  company: string;
  url: string;
  platform: string;
  /** The form to open for a job that waits only for a human check, on a site where Submit may be pressed. */
  checkUrl?: string | null;
}

/** The user's waiting checks, one form after another in one tab. */
export interface CheckRound {
  applicationId: string;
  /** How many more wait after this one. */
  left: number;
}

/** From GET /extension/easy-apply. */
export interface EasyApplyStatus {
  available: boolean;
  enabled: boolean;
  allowed: boolean;
  code: string;
  reason: string;
  nextAllowedAt: string | null;
  startedToday: number;
  dailyLimit: number;
  /** The user allowed opening jobs and pressing Submit without them. */
  auto: boolean;
  /** The next job may be opened right now. */
  autoNow: boolean;
  /** A form that stopped at questions the user has answered since. */
  retryUrl: string | null;
  rules: { excludeKeywords: string[]; includeKeywords: string[]; maxYearsRequired: number | null; graduationYears: number[] } | null;
}

/** From GET /extension/linkedin/reach: whom to look for on LinkedIn. */
export interface ReachTask {
  kind: 'request' | 'message';
  applicationId: string;
  company: string;
  searchUrl: string;
  skip: string[];
  /** Someone the user knows there: searchUrl is their profile. */
  person?: ReachPerson;
  /** When nobody the user knows works there, a request to someone else may go out, except to these people. */
  orRequest?: { skip: string[] };
}
export interface ReachPerson {
  name: string;
  profileUrl: string;
}
export interface ReachRunState {
  task: ReachTask | null;
  /** Whom the message is for, while the tab goes from the search to their profile and on to the message. */
  person?: ReachPerson;
  /** The person the attempt was taken for. */
  claim?: { id: string; name: string; text: string };
  plain?: boolean;
}

/** Reading the user's own profile, one page after another. */
export interface ProfileRunState {
  step: number;
  text: string[];
  skills: string[];
  partial?: boolean;
  /** The tab the user had in front, to go back to when they were away and the skills were read in front. */
  from?: number;
}

/** A job the extension looked at by itself, and what came of it, in words for the user. */
export interface RunJob {
  title: string;
  company?: string;
  why: string;
}

export interface LinkedInQueueJob {
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  visa: string | null;
  matchesRole: boolean;
}

/** From GET /extension/linkedin/discover: jobs from the user's alert emails, best first, and a ready-made search. */
export interface LinkedInQueue {
  searchUrl: string;
  setupUrl: string;
  easyApply: Omit<EasyApplyStatus, 'rules'>;
  jobs: LinkedInQueueJob[];
  withoutVisa: number;
}

/** From POST /extension/linkedin/job. */
export interface LinkedInJobFacts {
  profile: { skills: string[]; roles: string[]; years: number | null } | null;
  home: string[];
  countries: string[];
  sponsorCountries: string[];
  /** The app can apply on the company's own job board by itself. */
  canApply?: boolean;
  /** Companies applied to too recently for another application. */
  recentCompanies?: string[];
  /** The user keeps this company out. */
  excluded?: boolean;
}

/** What "Fill next job" goes by when it looks through the search results the user has open. */
export interface NextJobRules {
  opened: string[];
  roles: string[];
  recentCompanies: string[];
  rules: EasyApplyStatus['rules'];
  /** Jobs with a form on the company's own site count too. */
  anySite?: boolean;
}

export type StopReason =
  | 'captcha' | 'warning' | 'login_wall' | 'question_unanswered' | 'resume_unavailable' | 'resume_upload_failed' | 'form_changed' | 'closed' | 'unconfirmed' | 'error';

/** How filling one Easy Apply form ended. Filling never submits: what happens at Submit is decided afterwards. */
export type FillResult = { outcome: 'ready'; /** The file that goes with it. */ resume?: string } | { outcome: 'stopped'; reason: StopReason; questions: FieldDescriptor[] };

/** Resume bytes passed from the background worker to the page (base64, since runtime messages are JSON). */
export interface ResumeFile {
  name: string;
  type: string;
  base64: string;
}

export interface AutofillSummary {
  /** Required fields no answer was found for (descriptors, so the caller can name them). */
  unanswered: FieldDescriptor[];
  filled: number;
}

export interface SavedAnswer {
  key: string;
  question: string;
  answer: string;
}

/** From POST /extension/page/start. */
export interface PageStarted {
  applicationId: string;
  maySubmit: boolean;
  fillOnlyReason: string | null;
}

/** not_sent: the site rejected the form. unconfirmed: Submit was pressed but no confirmation showed. */
export type PageOutcome = 'submitted' | 'not_sent' | 'unconfirmed';
/** A human check the user met: when it showed and went away, never what they answered. left: it was still open when the form was given up. */
export interface CheckSeen { vendor: 'hcaptcha' | 'recaptcha' | 'turnstile' | 'other'; state: 'shown' | 'closed' | 'left'; seconds: number }

export interface GovFile {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  /** Prepared for this site's own photo and signature rules. */
  fits: boolean;
}

/** From POST /extension/gov/form. */
export interface GovHelp {
  answers: { key: string; value: string | null; userOnly: boolean }[];
  files: GovFile[];
}

/** From POST /extension/gov/plan (anonymized ReAct + HITL plan). */
export interface GovPlan {
  mode: 'react_llm' | 'deterministic';
  summary: string;
  canAutoFill: boolean;
  fillActions: { key: string; label: string; source: 'gov_detail' | 'gov_document'; targetKey: string }[];
  hitlGates: { key: string; label: string; kind: string; reason: string; blocking: boolean }[];
  trace: { step: number; thought: string; action: string; observation: string; status: 'ready' | 'needs_human' | 'blocked' }[];
}

export interface GovQueueJob {
  id: string;
  title: string;
  recruiter: string;
  applyUrl: string;
  closesAt: string | null;
  status: string | null;
  feeRupees: number | null;
}

export interface GovQueue {
  savedOnly: boolean;
  savedCount: number;
  openCount: number;
  jobs: GovQueueJob[];
}

export interface GovRunState {
  active: boolean;
  tabId?: number;
  job?: GovQueueJob;
  skippedIds?: string[];
}

export interface DomSnapshotField {
  label: string;
  fieldType: string;
  required: boolean;
  hasValue?: boolean;
}

export interface DomSnapshot {
  url: string;
  title?: string;
  headings?: string[];
  buttons?: string[];
  alerts?: string[];
  fields?: DomSnapshotField[];
  hasPasswordInput?: boolean;
  hasModal?: boolean;
  hasCaptchaFrame?: boolean;
  jobCardCount?: number;
}

export interface PageSnapshotAnalysis {
  platform: string;
  pageType: 'login' | 'signup' | 'form' | 'review' | 'confirmation' | 'error' | 'job_list' | 'job_detail' | 'blocker' | 'unknown';
  recommendedAction: 'fill_form' | 'click_apply' | 'submit_ready' | 'click_next' | 'close_modal' | 'advance_next' | 'login' | 'signup' | 'ask_user' | 'complete' | 'wait';
  actionText: string | null;
  blocker: 'captcha' | 'warning' | 'login_wall' | null;
  mode: 'deterministic' | 'llm';
  reasoning: string;
}

export const DEFAULT_API_BASE = 'http://localhost:3001/api/v1';

/** Messages: popup/content -> background. */
export type BgRequest =
  | AccountRequest
  | VaultRequest
  | SiteRequest
  | { type: 'state' }
  | { type: 'finishUpdate' }
  | { type: 'link'; code: string; consent: boolean }
  | { type: 'unlink' }
  | { type: 'tasks' }
  | { type: 'analyzePage'; snapshot: DomSnapshot }
  | { type: 'answers'; url: string; fields: FieldDescriptor[]; applicationId?: string; round?: boolean }
  | { type: 'saveAnswers'; answers: SavedAnswer[] }
  | { type: 'saveJob'; url: string; title?: string; company?: string }
  | { type: 'result'; applicationId: string; outcome: 'submitted' | 'abandoned'; pageUrl?: string }
  | { type: 'pageStart'; url: string; title?: string; company?: string }
  /** The user pressed "Submit for me": takes the one allowed attempt. */
  | { type: 'pageSubmit'; applicationId: string; url: string; round?: boolean }
  /** The user starts their waiting checks (popup), goes on without one of them, or stops (the form's tab). */
  | { type: 'checksStart' }
  | { type: 'checksSkip'; applicationId: string }
  | { type: 'checksStop' }
  | { type: 'pageResult'; applicationId: string; outcome: PageOutcome; pageUrl?: string }
  | { type: 'pageCheck'; applicationId: string; check: CheckSeen }
  /** From the popup: LinkedIn was connected or disconnected. From a LinkedIn page: signed in or out. */
  | { type: 'linkedInState'; state: 'connected' | 'signed_in' | 'signed_out' | 'off' }
  /** The user pressed Connect LinkedIn and Chrome is asking them. */
  | { type: 'linkedInConnecting' }
  /** Chrome allows LinkedIn: make sure the app knows. */
  | { type: 'linkedInSync' }
  /** The user pressed the button on the LinkedIn job page they have open. */
  | { type: 'easyRun' }
  /** url: the open job, so carrying on with it is not held up by its own start. */
  | { type: 'easyStatus'; url?: string }
  | { type: 'linkedInDiscover' }
  | { type: 'linkedInJob'; url: string; company?: string; applyUrl?: string; location?: string }
  /** The user pressed "Apply for me" on a LinkedIn job that takes applications on the company's own job board. */
  | { type: 'linkedInCompanyApply'; url: string; applyUrl: string; company?: string; auto?: boolean }
  /** From the tab that works by itself: this job fits, and only the user may send its form. */
  | { type: 'linkedInKeep'; url: string; applyUrl: string; title: string; company: string; location?: string; score: number; reason: string }
  /** From that tab on LinkedIn's jobs page: the lists LinkedIn made for the user. */
  | { type: 'linkedInPicks'; urls: string[] }
  /** From the tab that works by itself: LinkedIn redirected to /404/. Recovers once to plain searchUrl. */
  | { type: 'linkedIn404' }
  /** The user pressed "Fill next job" away from the search results: that tab opens the search, which carries on from there. */
  | { type: 'linkedInNext' }
  /** They pressed it on the search results. */
  | { type: 'linkedInNextRules' }
  /** The job their press leads to, so its form is filled once it is open. */
  | { type: 'linkedInGoing'; url: string }
  /** From a job that just opened: did a press on "Fill next job" lead here? Answers once. */
  | { type: 'linkedInArrived'; url: string }
  /** From the Easy Apply script, on the job page the user has open. */
  | { type: 'easyStart'; url: string; title?: string; company?: string }
  | { type: 'resumeFile'; applicationId: string }
  | { type: 'easyResult'; applicationId: string; outcome: 'ready' | 'submitted' | 'stopped'; reason?: StopReason; questions?: FieldDescriptor[] }
  /** Takes the one attempt to press Submit. Refused unless the user turned that on. */
  | { type: 'easySubmit'; applicationId: string }
  /** From a LinkedIn page: is this the tab that works by itself? */
  | { type: 'autoRun?' }
  | { type: 'autoStartNow' }
  /** From that tab: this job was not suitable. Answers whether to look at another. */
  /** From a tab nobody looks at, where Chrome holds timers back: answers after this time. */
  | { type: 'wait'; ms: number }
  | { type: 'autoPassed'; url?: string; job?: RunJob }
  /** From that tab: this job was submitted, so mark it opened and move on without counting as passed over. */
  | { type: 'autoAdvance'; url?: string; job?: RunJob }
  | { type: 'autoEnd'; end: 'done' | 'empty' | 'stopped'; job?: RunJob; note?: string }
  | { type: 'linkedInHold'; reason: 'captcha' | 'warning' }
  /** From that tab: is its task to write to someone? */
  | { type: 'reachTask' }
  /** Takes the one attempt to write to this person, and answers with the text. */
  | { type: 'reachClaim'; kind: ReachTask['kind']; profileUrl: string; name: string }
  /** The message is for this person: the tab opens their profile next. */
  | { type: 'reachPerson'; person: ReachPerson }
  /** No notes left this month: the request goes without one. */
  | { type: 'reachPlain' }
  | { type: 'reachResult'; outcome: 'sent' | 'unconfirmed' | 'skipped' }
  | { type: 'reachNone' }
  /** From that tab: is its task to read the user's own profile, and which page of it? */
  | { type: 'profileStep' }
  | { type: 'profilePart'; step: string; text: string; skills?: string[]; partial?: boolean }
  /** From the government form script. The page's address comes from Chrome, not from the page. */
  | { type: 'govForm'; fields: { key: string; label: string }[] }
  | { type: 'govPlan'; fields: { key: string; label: string; fieldType?: string; required?: boolean }[]; uploads: { key: string; label: string; required?: boolean }[] }
  | { type: 'govFile'; id: string }
  | { type: 'govQueue' }
  | { type: 'govStatus'; id: string; status: 'saved' | 'applying' | 'applied' }
  | { type: 'govRunStart'; id?: string }
  | { type: 'govRunNext'; outcome: 'applied' | 'skipped' }
  | { type: 'govRunState' }
  | { type: 'govRunStop' }
  | { type: 'setApiBase'; apiBase: string };

export type BgResponse<T = any> = { ok: true; data: T } | { ok: false; error: string };

export const CONSENT_TEXT =
  'Allow QwikApply to fill application forms in this browser using my profile. Until I turn on applying by itself, which has its own warning, nothing is sent unless I press Submit on the site or tell QwikApply to submit that one.';
