/**
 * Process roles. One codebase, three deployments:
 *   api    HTTP only. No apply-queue processor, no @Cron jobs, no browser work.
 *   worker No HTTP. Runs the BullMQ apply processor and every @Cron job.
 *   all    Both in one process (default for local dev).
 */
export type ProcessRole = 'api' | 'worker' | 'all';

export const PROCESS_ROLES: readonly ProcessRole[] = ['api', 'worker', 'all'];

export function isProcessRole(value: unknown): value is ProcessRole {
  return typeof value === 'string' && (PROCESS_ROLES as readonly string[]).includes(value);
}

/** Reads ROLE (default `all`). Throws on an unknown value so a typo cannot silently run everything. */
export function resolveRole(raw: string | undefined = process.env.ROLE): ProcessRole {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return 'all';
  if (!isProcessRole(value)) {
    throw new Error(`Invalid ROLE "${raw}". Expected one of: ${PROCESS_ROLES.join(', ')}`);
  }
  return value;
}

/** Whether this role serves HTTP. */
export const servesHttp = (role: ProcessRole): boolean => role !== 'worker';

/** Whether this role runs queue processors and scheduled jobs. */
export const runsBackground = (role: ProcessRole): boolean => role !== 'api';
