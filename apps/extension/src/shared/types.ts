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
  rules: { excludeKeywords: string[]; includeKeywords: string[]; maxYearsRequired: number | null; graduationYears: number[] } | null;
}

export type StopReason =
  | 'captcha' | 'warning' | 'login_wall' | 'question_unanswered' | 'resume_unavailable' | 'resume_upload_failed' | 'form_changed' | 'closed' | 'error';

/** How filling one Easy Apply form ended. There is no "submitted": only the user submits. */
export type FillResult = { outcome: 'ready' } | { outcome: 'stopped'; reason: StopReason; questions: FieldDescriptor[] };

/** Resume bytes passed from the background worker to the page (base64, since runtime messages are JSON). */
export interface ResumeFile {
  name: string;
  type: string;
  base64: string;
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
  | { type: 'easyStatus' }
  /** From the Easy Apply script, on the job page the user has open. */
  | { type: 'easyStart'; url: string; title?: string; company?: string }
  | { type: 'resumeFile'; applicationId: string }
  | { type: 'easyResult'; applicationId: string; outcome: 'ready' | 'submitted' | 'stopped'; reason?: StopReason }
  | { type: 'setApiBase'; apiBase: string };

export type BgResponse<T = any> = { ok: true; data: T } | { ok: false; error: string };

export const CONSENT_TEXT =
  'Allow QwikApply to fill application forms in this browser using my profile. I check and submit every application myself.';
