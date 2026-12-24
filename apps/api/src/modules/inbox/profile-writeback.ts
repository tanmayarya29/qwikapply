/**
 * When the user answers an Inbox question that asks for a canonical, user-level fact, the answer is also
 * written to their profile, so every other company's wording of the same question resolves automatically.
 * Pure: returns the profile patch, the caller persists it.
 */
import {
  NO_RE,
  YES_RE,
  countryCode,
  countryInLabel,
  detectAnswerCategory,
  isSponsorNegated,
  questionIdentity,
} from '../profile/answer-resolver';
import type { ResolverProfile } from '../profile/answer-resolver';
import type { InboxQuestion } from './inbox.types';

export interface ProfilePatch {
  requiresSponsorship?: boolean;
  willingToRelocate?: boolean;
  noticePeriodDays?: number;
  earliestStartDate?: Date;
  workAuthorization?: Record<string, string>;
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
  profile: ResolverProfile,
  now: Date = new Date(),
): ProfilePatch {
  if (q.fieldType === 'file' || !answer?.trim()) return {};
  const cat = detectAnswerCategory(q.label, q.key);
  if (!cat) return {};
  const n = questionIdentity(q.label, q.key);
  const bool = toBool(answer);

  switch (cat) {
    case 'sponsorship':
      return bool === null ? {} : { requiresSponsorship: isSponsorNegated(n) ? !bool : bool };
    case 'relocation':
      return bool === null ? {} : { willingToRelocate: bool };
    case 'late_hours':
      return bool === null ? {} : { extra: { lateHoursOk: bool } };
    case 'privacy_ack':
      return bool === true ? { extra: { acknowledgePrivacyNotices: true } } : {};
    case 'notice_period': {
      const days = parseNoticeDays(answer);
      return days === null ? {} : { noticePeriodDays: days };
    }
    case 'start_date': {
      const d = parseStartDate(answer, now);
      return d ? { earliestStartDate: d } : {};
    }
    case 'work_authorization': {
      if (bool === null) return {};
      const cc = countryInLabel(n) ?? countryCode(profile.country);
      if (!cc) return {};
      const current = profile.workAuthorization && typeof profile.workAuthorization === 'object' ? (profile.workAuthorization as Record<string, string>) : {};
      const positive = ['citizen', 'permanent_resident', 'work_visa'].includes(current[cc]);
      // "Yes" does not say HOW the candidate is authorized, so an existing status is kept; otherwise the generic one.
      const status = bool ? (positive ? current[cc] : 'work_visa') : 'needs_sponsorship';
      const patch: ProfilePatch = { workAuthorization: { ...current, [cc]: status } };
      if (/\bsponsor/.test(n)) patch.requiresSponsorship = !bool; // "authorized to work without sponsorship?"
      return patch;
    }
  }
}

/** Merge several patches (later wins; extra and workAuthorization are merged key-wise). */
export function mergePatches(patches: ProfilePatch[]): ProfilePatch {
  const out: ProfilePatch = {};
  for (const p of patches) {
    const { extra, workAuthorization, ...rest } = p;
    Object.assign(out, rest);
    if (extra) out.extra = { ...out.extra, ...extra };
    if (workAuthorization) out.workAuthorization = { ...out.workAuthorization, ...workAuthorization };
  }
  return out;
}
