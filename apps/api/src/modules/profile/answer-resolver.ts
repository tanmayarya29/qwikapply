/**
 * Deterministic answer resolution for application-form fields.
 * Pure: no I/O. Rule of thumb: return null when unsure, a wrong answer is worse than asking.
 */

import { matchNumberOption, matchOption } from '../../common/form-rules/option-match';
import { cleanQuestionText, notAQuestion } from '../../common/form-rules/question-text';
import { isUserOnly, onlyPromises } from '../../common/form-rules/user-only';
import { deriveAnswer, fallbackAnswer } from './derived-answers';
import type { DerivedContext } from './derived-answers';

export type FieldType =
  | 'text' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file'
  | 'email' | 'tel' | 'url' | 'number' | 'date';

export interface ResolverField {
  key: string;
  label: string;
  fieldType: FieldType;
  options?: string[];
  required: boolean;
}

export interface ResolverProfile {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  country?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  portfolioUrl?: string | null;
  willingToRelocate?: boolean | null;
  remotePreference?: string | null;
  salaryExpectation?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
  noticePeriodDays?: number | null;
  earliestStartDate?: Date | string | null;
  yearsExperience?: number | null;
  extra?: unknown;
}

export interface ResolverQAEntry {
  question: string;
  answer: string;
}

export interface ResolvedAnswer {
  answer: string | null;
  source: 'profile' | 'qa' | 'derived' | null;
  confidence: number;
  /** Short human-readable reason, set for derived answers (e.g. "Rubrik not in your work history"). */
  basis?: string;
}

const NONE: ResolvedAnswer = { answer: null, source: null, confidence: 0 };

/** Lowercase, drop "(required)"/asterisks/punctuation, collapse whitespace. Used as the question identity. */
export function normalizeQuestion(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/\((required|optional)\)/g, ' ')
    .replace(/\*/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeKey(key: string): string {
  return normalizeQuestion((key ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' '));
}

/**
 * THE question identity: the cleaned, normalized label, else the normalized field key. `resolveAnswer` looks
 * Q&A-bank entries up by it and the Inbox saves answers under it, so a saved answer is always found again.
 */
export function questionIdentity(label: string | null | undefined, key: string | null | undefined): string {
  return normalizeQuestion(cleanQuestionText(label)) || normalizeKey(key ?? '');
}

function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter(Boolean));
}

function jaccard(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export const YES_RE = /^(yes|true|y)\b/i;
export const NO_RE = /^(no|false|n)\b/i;
const NA_RE = /^n\/?a$/i;

export function isChoice(f: ResolverField): boolean {
  return (f.fieldType === 'select' || f.fieldType === 'radio') && Array.isArray(f.options) && f.options.length > 0;
}

export function yesNo(value: boolean | null | undefined, f: ResolverField): string | null {
  if (value === null || value === undefined) return null;
  if (f.fieldType === 'checkbox') return value ? 'true' : 'false';
  if (isChoice(f)) {
    const opts = f.options!.filter((o) => !NA_RE.test(o.trim()));
    const hit = opts.filter((o) => (value ? YES_RE.test(o.trim()) : NO_RE.test(o.trim())));
    return hit.length === 1 ? hit[0] : null;
  }
  return value ? 'Yes' : 'No';
}

/** Validate/convert a string answer for the field. Null if it cannot be expressed. */
function conform(answer: string | null | undefined, f: ResolverField): string | null {
  if (answer === null || answer === undefined || answer === '') return null;
  if (isChoice(f)) return matchOption(answer, f.options!);
  return answer;
}

const COUNTRY_CODES: Record<string, string> = {
  'united states': 'US', 'united states of america': 'US', usa: 'US', us: 'US', america: 'US',
  canada: 'CA', 'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', england: 'GB',
  india: 'IN', germany: 'DE', france: 'FR', australia: 'AU', netherlands: 'NL', ireland: 'IE',
  singapore: 'SG', spain: 'ES', italy: 'IT', brazil: 'BR', mexico: 'MX', 'new zealand': 'NZ',
  switzerland: 'CH', sweden: 'SE', poland: 'PL', japan: 'JP', 'united arab emirates': 'AE', uae: 'AE',
};

export function countryCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return COUNTRY_CODES[normalizeQuestion(t)] ?? null;
}

function isoDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ canonical answer categories
// Shared by the resolver (profile rules) and the Inbox (which writes a one-time answer back to the profile).
export const RE_RELOCATE = /\brelocat/;
export const RE_NOTICE = /\bnotice\b/;
export const RE_START_DATE = /\b(start date|earliest start|available to start|when can you start|availability date|date available)\b/;
const RE_LATE_A = /\boverlap\w*|\b(night|evening|late|overnight) (shifts?|hours)\b|\bshifts?\b|\bwork(ing)? (late|nights?|evenings?)\b|\b(us|north american|pst|est|pacific|eastern) (business |working |office )?hours\b|\boff hours\b/;
const RE_LATE_B = /\b(us|u s|pst|pt|est|et|cst|pacific|eastern|central|time ?zones?|north america\w*|overseas|onshore|hours|shifts?)\b/;

export const isLateHoursQuestion = (n: string) => RE_LATE_A.test(n) && RE_LATE_B.test(n);

export type AnswerCategory =
  | 'relocation' | 'late_hours' | 'notice_period' | 'start_date';

/** Which canonical, user-level fact a question asks for (null for company-specific or other questions). */
export function detectAnswerCategory(label: string | null | undefined, key?: string | null): AnswerCategory | null {
  const n = questionIdentity(label, key);
  if (!n || isUserOnly(label, key)) return null;
  if (RE_RELOCATE.test(n)) return 'relocation';
  if (isLateHoursQuestion(n)) return 'late_hours';
  if (RE_NOTICE.test(n)) return 'notice_period';
  if (RE_START_DATE.test(n)) return 'start_date';
  return null;
}

export function extraFlag(p: ResolverProfile, key: string): boolean | undefined {
  const e = p.extra;
  if (!e || typeof e !== 'object') return undefined;
  const v = (e as Record<string, unknown>)[key];
  return typeof v === 'boolean' ? v : undefined;
}

function fromProfile(n: string, f: ResolverField, p: ResolverProfile): string | null | undefined {
  // Returns undefined when no rule matched, null when a rule matched but there is no usable answer.
  const full = [p.firstName, p.lastName].filter(Boolean).join(' ') || null;

  if (/\b(how did you (hear|find)|where did you (hear|find)|referral source|source of application)\b/.test(n)) return null;

  if (RE_RELOCATE.test(n)) return yesNo(p.willingToRelocate, f);
  if (isLateHoursQuestion(n)) {
    const v = extraFlag(p, 'lateHoursOk');
    return v === undefined ? undefined : yesNo(v, f);
  }

  if (/\b(salary|compensation|pay)\b.*\b(expect\w*|desired|requirement\w*|range)\b|\bexpected (salary|compensation|pay)\b|\bdesired (salary|compensation)\b|\bsalary\b/.test(n)) {
    if (p.salaryExpectation === null || p.salaryExpectation === undefined) return null;
    if (isChoice(f)) return matchNumberOption(p.salaryExpectation, f.options!);
    if (f.fieldType === 'number') return String(p.salaryExpectation);
    const per = p.salaryPeriod && p.salaryPeriod !== 'year' ? ` per ${p.salaryPeriod}` : '';
    return `${p.salaryExpectation} ${p.salaryCurrency || 'USD'}${per}`;
  }
  if (RE_NOTICE.test(n)) {
    if (p.noticePeriodDays === null || p.noticePeriodDays === undefined) return null;
    if (isChoice(f)) return matchNumberOption(p.noticePeriodDays, f.options!);
    if (f.fieldType === 'number') return String(p.noticePeriodDays);
    return p.noticePeriodDays === 0 ? 'Immediately' : `${p.noticePeriodDays} days`;
  }
  if (RE_START_DATE.test(n)) {
    return isoDate(p.earliestStartDate);
  }
  if (/\byears\b.*\bexperience\b|\bexperience\b.*\byears\b|\bhow many years\b/.test(n)) {
    if (p.yearsExperience === null || p.yearsExperience === undefined) return null;
    if (isChoice(f)) return matchNumberOption(p.yearsExperience, f.options!);
    return String(p.yearsExperience);
  }

  if (/\bfirst name\b|\bgiven name\b|^first$|\bpreferred (first )?name\b/.test(n)) return p.firstName ?? null;
  if (/\blast name\b|\bsurname\b|\bfamily name\b|^last$/.test(n)) return p.lastName ?? null;
  if (/^(your |full |legal |full legal )?name$|\bfull (legal )?name\b|^your name$/.test(n)) return full;

  if (/\be ?mail\b/.test(n)) return p.email ?? null;
  if (/\b(phone type|country code|phone extension)\b/.test(n)) return null;
  if (/\b(phone|mobile|telephone|cell)\b/.test(n)) return p.phone ?? null;
  if (/\blinkedin\b/.test(n)) return p.linkedinUrl ?? null;
  if (/\bgithub\b/.test(n)) return p.githubUrl ?? null;
  if (/\b(website|portfolio|personal (site|url|page))\b/.test(n)) return p.portfolioUrl ?? null;

  if (/\bcity\b|\btown\b/.test(n)) return p.city ?? null;
  if (/\bcountry\b/.test(n)) return p.country ?? null;
  if (/\b(state|province|zip|postal|street|address)\b/.test(n)) return null;
  if (/\blocation\b|\bwhere are you (based|located)\b|\bcurrent location\b/.test(n)) {
    const parts = [p.city, p.country].filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  return undefined;
}

function fromQA(n: string, f: ResolverField, qa: ResolverQAEntry[]): ResolvedAnswer | null {
  const scored = qa
    .map((e) => {
      const nq = questionIdentity(e.question, null);
      const score = nq === n ? 1 : jaccard(nq, n);
      return { e, score };
    })
    .filter((x) => x.score >= 0.8 && x.e.answer?.trim())
    .sort((a, b) => b.score - a.score);
  for (const { e, score } of scored) {
    const answer = conform(e.answer.trim(), f);
    if (answer) return { answer, source: 'qa', confidence: score === 1 ? 0.9 : Math.round(score * 85) / 100 };
  }
  return null;
}

export function resolveAnswer(
  field: ResolverField,
  profile: ResolverProfile,
  qaEntries: ResolverQAEntry[],
  ctx?: Omit<DerivedContext, 'profile'>,
): ResolvedAnswer {
  if (field.fieldType === 'file') return NONE;
  // Visa, legal, demographic, signature and terms questions are the user's alone; traps and human checks are left untouched.
  if (isUserOnly(field.label, field.key) || onlyPromises(field.options, field.label) || notAQuestion(field.label, field.key)) return NONE;
  const n = questionIdentity(field.label, field.key);
  if (!n) return NONE;

  // 1. Derived from evidence (work history, location, resume tech).
  const d = deriveAnswer(field, n, { ...ctx, profile });
  if (d?.answer) return { answer: d.answer, source: 'derived', confidence: 0.85, basis: d.basis };

  // 2. Deterministic profile rules (skipped when a derived rule claimed the question but had no evidence).
  if (!d?.block && field.fieldType !== 'checkbox') {
    const v = fromProfile(n, field, profile);
    if (typeof v === 'string') {
      const a = conform(v, field);
      if (a) return { answer: a, source: 'profile', confidence: 0.95 };
    }
  }
  // 3. The user's own earlier answers.
  const own = fromQA(n, field, qaEntries);
  if (own) return own;
  // 4. What the app knows about how it found the job.
  const known = fallbackAnswer(field, n, ctx ?? {});
  return known?.answer ? { answer: known.answer, source: 'derived', confidence: 0.85, basis: known.basis } : NONE;
}
