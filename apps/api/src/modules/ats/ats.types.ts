import type { Page } from 'patchright';

export type AtsId = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'workable';

export interface AtsJobRef {
  ats: AtsId;
  boardToken: string;
  jobId: string;
}

export interface DiscoveredJob {
  ats: AtsId;
  boardToken: string;
  externalId: string;
  title: string;
  url: string;
  location?: string;
  /** For a remote job: where the board says it is open, when the location line doesn't. */
  remoteFrom?: string[];
  department?: string;
  descriptionHtml?: string;
  descriptionText?: string;
  postedAt?: Date;
  updatedAt?: Date;
  remote?: boolean;
  /** Pay as the employer published it on the board, ready to show. Never estimated. */
  salary?: string;
}

export interface ApplyField {
  key: string;
  label: string;
  fieldType:
    | 'text'
    | 'textarea'
    | 'select'
    | 'radio'
    | 'checkbox'
    | 'multiselect'
    | 'file'
    | 'email'
    | 'tel'
    | 'url'
    | 'number'
    | 'date';
  required: boolean;
  options?: { label: string; value: string }[];
  /** how to fill it */
  selector?: string;
  meta?: Record<string, unknown>;
}

export interface ApplyPlan {
  ref: AtsJobRef;
  applyUrl: string;
  fields: ApplyField[];
}

export interface FilledValue {
  key: string;
  value: string | string[] | { filePath: string };
}

export interface FillReport {
  filled: string[];
  failed: { key: string; error: string }[];
}

export type ConfirmResult = {
  /** 'security_code': the site emailed a verification code and is waiting for it; the application is NOT complete yet. */
  status: 'submitted' | 'error' | 'unknown' | 'security_code';
  messages?: string[];
};

export interface AtsAdapter {
  id: AtsId;
  /** Parse a posting/board/apply URL (incl. embeds like boards.greenhouse.io/embed/job_app?for=x&token=y, job-boards.greenhouse.io, jobs.lever.co, jobs.ashbyhq.com). */
  parseUrl(url: string): { boardToken: string; jobId?: string } | null;
  /** Public listing API (no auth). */
  listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]>;
  /** Build the field list for a posting, preferring the public API's question schema; may fall back to reading the DOM. */
  plan(ref: AtsJobRef, signal?: AbortSignal): Promise<ApplyPlan>;
  /**
   * Optional: refine a plan by reading the live form DOM (page already at plan.applyUrl).
   * Needed for Ashby, whose public API exposes no question schema.
   */
  discoverFields?(page: Page, plan: ApplyPlan): Promise<ApplyPlan>;
  /** Fill a Playwright/patchright Page already at plan.applyUrl. Never clicks submit. */
  fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport>;
  /** Click the final submit control. */
  submit(page: Page): Promise<void>;
  /** After submit: did it go through? 'submitted' | 'error' (with validation messages) | 'unknown' */
  confirm(page: Page): Promise<ConfirmResult>;
  /**
   * Optional: enter an emailed security code on the challenge confirm() reported ('security_code'), click the
   * resubmit control, and return the re-confirmed result. Never re-clicks the original submit.
   */
  enterSecurityCode?(page: Page, code: string): Promise<ConfirmResult>;
}

export interface AdapterOptions {
  /** Human-like pauses between interactions. `false` disables (tests). Default: small random delays. */
  humanDelay?: false | { minMs: number; maxMs: number };
  /** Max time to wait for form elements (ms). Default 8000. */
  stepTimeoutMs?: number;
  /** Max time confirm() polls for a success signal / validation errors after the submit click (ms). Default 15000. */
  confirmTimeoutMs?: number;
  /** Max time to wait for an asynchronous file upload to be confirmed by the form (ms). Default 30000. */
  uploadTimeoutMs?: number;
}
