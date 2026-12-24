/**
 * Queue names. Only queues that have a producer AND a consumer are registered.
 * Add new names here when a real worker exists for them.
 */
export const QUEUE_NAMES = {
  /** All application runs. The platform is carried in the job data, not the queue name. */
  APPLY: 'apply',
  /** Renders a resume's structured content to a PDF. Consumed where a browser exists (worker/all). */
  RESUME_RENDER: 'resume-render',
} as const;

export interface ApplyJobData {
  applicationId: string;
  userId: string;
  platform: string;
  /** Explicit user override: run even though a previous submit click was never confirmed. */
  force?: boolean;
  /**
   * The user started this run explicitly (POST /automation/apply, "apply now"). Skips the approval gate
   * (still honors dryRun). Absent/false for autopilot and inbox-driven re-runs.
   */
  userInitiated?: boolean;
}

export interface ResumeRenderJobData {
  userId: string;
  resumeId: string;
}
