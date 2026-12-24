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
}

export interface AnswerResult {
  key: string;
  value: string | null;
  source: string | null;
}

export interface Task {
  applicationId: string;
  jobTitle: string;
  company: string;
  url: string;
  platform: string;
  /** Decided by the server from the user's autopilot policy. Absent on older servers (treated as not allowed). */
  autoSubmit?: { allowed: boolean; code: string; reason: string };
}

/** Day counters and pacing the server returns with the tasks. */
export interface AutoInfo {
  appliedToday: number;
  appliedTodayTotal: number;
  dailyCap: number;
  linkedinCap: number | null;
  paused: boolean;
  dryRun: boolean;
  minGapSeconds: { min: number; max: number };
  /** This browser's server-side auto-apply opt-in. Absent on older servers. */
  autoApplyConsented?: boolean;
  /** Per-user controls from Settings on the web. Absent on older servers (treated as on / one tab). */
  linkedinApplyEnabled?: boolean;
  /** 2: a LinkedIn scan may run while an application is in progress (separate background tabs). */
  extensionTabs?: number;
  /** The user's limits; the Easy Apply runner skips jobs whose page says they are not open to the user. */
  eligibility?: { maxYearsRequired: number | null; graduationYears: number[] };
}

export interface ScanLimits {
  maxScansPerDay: number;
  minGapMinutes: number;
  maxPagesPerSearch: number;
}

/** The final result of one automatic Easy Apply run, as reported to the API. */
export type EasyApplyResult =
  | { outcome: 'submitted'; alreadyApplied?: boolean }
  | { outcome: 'needs_input'; reason: string; questions: FieldDescriptor[] }
  | { outcome: 'external'; url: string | null }
  /** The job page says the role is not open to this user (too many years asked, another graduating batch). Nothing was filled. */
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string };

/** Resume bytes passed from the background worker to the page (base64, since runtime messages are JSON). */
export interface ResumeFile {
  name: string;
  type: string;
  base64: string;
}

/** What the popup shows about the automatic runner. */
export interface AutoStatus {
  enabled: boolean;
  paused: boolean;
  running: { applicationId: string; title: string; company: string } | null;
  last: { title: string; outcome: string; detail?: string; at: number } | null;
  info: AutoInfo | null;
  nextRunAt: number | null;
}

export interface AutofillSummary {
  /** Required fields no answer was found for (descriptors, so the server can raise Inbox questions). */
  unanswered?: FieldDescriptor[];
  filled: number;
  /** Required fields we had no answer for (highlighted amber). */
  needsYou: number;
  /** File inputs the user must attach themselves. */
  files: number;
  total: number;
}

export const DEFAULT_API_BASE = 'http://localhost:3001/api/v1';

/** Messages: popup/content -> background. */
export type BgRequest =
  | { type: 'state' }
  | { type: 'link'; code: string; consent: boolean }
  | { type: 'unlink' }
  | { type: 'tasks' }
  | { type: 'answers'; url: string; fields: FieldDescriptor[] }
  | { type: 'saveJob'; url: string; title?: string; company?: string }
  | { type: 'result'; applicationId: string; outcome: 'submitted' | 'abandoned'; pageUrl?: string }
  | { type: 'autoStatus' }
  | { type: 'autoSet'; enabled?: boolean; paused?: boolean }
  /** Toggle auto-apply: records/clears the opt-in on the server first; local state follows the server's answer. */
  | { type: 'autoConsent'; enabled: boolean }
  /** From the Easy Apply content script. */
  | { type: 'resumeFile'; applicationId: string }
  | { type: 'beforeSubmit'; applicationId: string }
  | { type: 'autoDone'; applicationId: string; result: EasyApplyResult; pageUrl?: string }
  | { type: 'setApiBase'; apiBase: string }
  | { type: 'scanStatus' }
  /** Toggle the scheduled LinkedIn scan (only possible while auto-apply is on). */
  | { type: 'scanSet'; enabled: boolean }
  /** Run a scan now (still subject to the server's limits). */
  | { type: 'scanNow' }
  /** From the scan content script, with the cards of one search. */
  | { type: 'scanDone'; result: ScanPageResult };

export type BgResponse<T = any> = { ok: true; data: T } | { ok: false; error: string };

export const CONSENT_TEXT =
  'Allow QwikApply to fill application forms in this browser using my profile. Nothing is submitted for me unless I turn on auto-apply.';

/** Shown beside the auto-apply toggle; turning it on records this opt-in on the server for this browser. */
export const AUTO_APPLY_CONSENT_TEXT =
  'QwikApply will submit LinkedIn Easy Apply applications for me in a background tab, within my autopilot limits, and will browse LinkedIn job search pages in a background tab to find jobs for me. LinkedIn may limit accounts that apply too fast.';

/** Shown beside the "Scan LinkedIn for jobs automatically" toggle. */
export const SCAN_NOTE_TEXT =
  'Opens your saved job searches (Easy Apply, your chosen levels and date window) one by one in a background tab a few times a day, a few searches per scan until every role and place combination is covered, reads the job list and sends it to QwikApply. It never opens a job page or clicks anything except next-page controls.';

// ---------------------------------------------------------------- LinkedIn scan

/** One job card read from a LinkedIn results list. Matches POST /extension/scan-results. */
export interface ScanCard {
  externalId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  isEasyApply: boolean;
  postedText: string;
}

export type ScanBlockReason = 'login_wall' | 'captcha' | 'unusual_activity' | 'no_cards';

/** What the scan script reports for one search (all of its pages). */
export type ScanPageResult = ScanPageOutcome & {
  /** What the reader saw on the page, for the server's audit record. */
  diag?: ScanDiag;
};

/** What the page reader saw on one results page. Matches `diag` of POST /extension/scan-results. */
export interface ScanDiag {
  visibility: string;
  domCards: number;
  embeddedCards: number;
  /** Laid-out cards that are still empty (virtualised list). */
  placeholders: number;
  /** All `[data-occludable-job-id]` elements. */
  occludableIds: number;
  scrolls: number;
  path: string;
}

export type ScanPageOutcome =
  | { status: 'ok'; cards: ScanCard[]; pages: number; /** The page said there are no results. */ empty?: boolean }
  /** Stopped on purpose: the scanner pauses itself until the user resumes it. Cards read before the stop are kept. */
  | { status: 'blocked'; reason: ScanBlockReason; cards: ScanCard[]; pages: number }
  /** The list never appeared (slow or empty page): nothing to report, no pause. */
  | { status: 'timeout'; cards: ScanCard[]; pages: number };

export interface ScanPlanSearch {
  id: string;
  label: string;
  url: string;
  /** Role + place + Easy Apply + the same posted window: opened once when the filtered page has no results. Absent on older servers. */
  relaxedUrl?: string;
}

export interface ScanPlan {
  searches: ScanPlanSearch[];
  /** All role x place combinations, where this run starts, and how many were searched before it. Absent on older servers. */
  totalCombinations?: number;
  cursor?: number;
  coveredSoFar?: number;
  limits: ScanLimits;
  extensionTabs?: number;
  /** How many LinkedIn search tabs the scan may run at once. Absent on older servers (one tab). */
  scanParallel?: number;
  allowed: boolean;
  code: string;
  reason: string;
  nextAllowedAt: string | null;
  scansToday: number;
  lastScanAt: string | null;
}

export interface ScanCounts {
  received: number;
  created: number;
  duplicates: number;
  skipped: number;
}

/** One tab of a running scan, working through searches one after another. */
export interface ScanLane {
  id: number;
  /** null until the tab is opened (lanes start a few seconds apart). */
  tabId: number | null;
  /** Index of the search this lane is reading. */
  index: number;
  /** The search is being read on its broader fallback page. */
  relaxed?: boolean;
  /** 0-based results page being read (URL paging, 25 results per page). */
  page?: number;
  /** Job ids already read on earlier pages of this search. */
  seen?: string[];
  /** The work window the tab lives in, when it has its own window. */
  windowId?: number;
  searchStartedAt?: number;
  step?: string;
}

/** Where a running scan is: "3 tabs searching: A, B, C · 7 of 20 done" (one tab: "Search 7 of 20: A"). */
export interface ScanProgress {
  /** 1-based number of the first search being read (done + 1). */
  index: number;
  of: number;
  /** Searches finished so far. */
  done: number;
  /** Labels of the searches open right now, one per tab. */
  running: string[];
  /** Label of the first running search. */
  label: string;
  /** The filtered page had no results, so the broader fallback page is being read. */
  relaxed: boolean;
  /** Combinations covered so far (including the ones before this run), and in total. */
  covered: number;
  total: number;
}

/** What the popup shows about the scanner. */
export interface ScanStatus {
  progress: ScanProgress | null;
  /** Combinations covered after the last scan (null until one finished). */
  coverage: { covered: number; total: number; at: number } | null;
  enabled: boolean;
  running: boolean;
  /** Set when the scanner stopped itself (captcha, login wall, ...); cleared by "Scan now" or by toggling it. */
  paused: { reason: string; message: string; at: number } | null;
  last: { at: number; found: number; created: number; message?: string } | null;
  nextAt: number | null;
  /** Why the server would not allow a scan at the last check (outside hours, daily limit, ...). */
  blocked: string | null;
  /** The server's scan limits for this user (from Settings on the web); null until first read. */
  limits: ScanLimits | null;
}
