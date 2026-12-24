/**
 * When the user answers an Inbox question that asks for a canonical, user-level fact, the answer is also
 * written to their profile, so every other company's wording of the same question resolves automatically.
 * Pure: returns the profile patch, the caller persists it.
 */
import { NO_RE, YES_RE, detectAnswerCategory } from '../profile/answer-resolver';
import type { InboxQuestion } from './inbox.types';

export interface ProfilePatch {
  willingToRelocate?: boolean;
  noticePeriodDays?: number;
  earliestStartDate?: Date;
  /** Flags merged into ApplicationProfile.extra. */
  extra?: Record<string, boolean>;
}

const toBool = (answer: string): boolean | null => {
  const a = answer.trim();
  if (YES_RE.test(a)) return true;
  if (NO_RE.test(a)) return false;
  return null;
};

export function parseNoticeDays(answer: string): number | null {
  const a = answer.trim().toLowerCase();
  if (/^(immediate(ly)?|no notice|none|0)$/.test(a)) return 0;
  const m = /^(\d{1,3})\s*(day|days|week|weeks|month|months)$/.exec(a);
  if (!m) return null; // ranges like "1-3 months" are ambiguous
  const days = Number(m[1]) * (m[2].startsWith('week') ? 7 : m[2].startsWith('month') ? 30 : 1);
  return days <= 365 ? days : null;
}

export function parseStartDate(answer: string, now: Date): Date | null {
  const a = answer.trim();
  if (!/\d{4}/.test(a)) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(a) ? new Date(`${a}T00:00:00Z`) : new Date(a);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() < now.getTime() - 86400000) return null; // a past date is stale, not a standing answer
  return d.getFullYear() <= now.getFullYear() + 3 ? d : null;
}

/** The profile patch implied by one answered question (empty when it is not a canonical category). */
export function profilePatchFromAnswer(
  q: Pick<InboxQuestion, 'key' | 'label' | 'fieldType'>,
  answer: string,
  now: Date = new Date(),
): ProfilePatch {
  if (q.fieldType === 'file' || !answer?.trim()) return {};
  const cat = detectAnswerCategory(q.label, q.key);
  if (!cat) return {};
  const bool = toBool(answer);

  switch (cat) {
    case 'relocation':
      return bool === null ? {} : { willingToRelocate: bool };
    case 'late_hours':
      return bool === null ? {} : { extra: { lateHoursOk: bool } };
    case 'notice_period': {
      const days = parseNoticeDays(answer);
      return days === null ? {} : { noticePeriodDays: days };
    }
    case 'start_date': {
      const d = parseStartDate(answer, now);
      return d ? { earliestStartDate: d } : {};
    }
  }
}

/** Merge several patches (later wins; extra is merged key-wise). */
export function mergePatches(patches: ProfilePatch[]): ProfilePatch {
  const out: ProfilePatch = {};
  for (const p of patches) {
    const { extra, ...rest } = p;
    Object.assign(out, rest);
    if (extra) out.extra = { ...out.extra, ...extra };
  }
  return out;
}
