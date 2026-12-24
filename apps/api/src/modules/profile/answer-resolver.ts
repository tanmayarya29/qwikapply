/**
 * Deterministic answer resolution for application-form fields.
 * Pure: no I/O. Rule of thumb: return null when unsure, a wrong answer is worse than asking.
 */

import { deriveAnswer } from './derived-answers';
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
  workAuthorization?: unknown;
  requiresSponsorship?: boolean | null;
  willingToRelocate?: boolean | null;
  remotePreference?: string | null;
  salaryExpectation?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
  noticePeriodDays?: number | null;
  earliestStartDate?: Date | string | null;
  yearsExperience?: number | null;
  eeoOptIn?: boolean | null;
  eeo?: unknown;
  extra?: unknown;
}

export interface ResolverQAEntry {
  question: string;
  answer: string;
}

export interface ResolvedAnswer {
  answer: string | null;
  source: 'profile' | 'qa' | 'eeo_decline' | 'derived' | null;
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
 * THE question identity: the normalized label, else the normalized field key. `resolveAnswer` looks
 * Q&A-bank entries up by it and the Inbox saves answers under it, so a saved answer is always found again.
 */
export function questionIdentity(label: string | null | undefined, key: string | null | undefined): string {
  return normalizeQuestion(label ?? '') || normalizeKey(key ?? '');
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
const DECLINE_RE = /decline|prefer not|don'?t wish|do not wish|choose not|not to (say|answer|disclose|identify)/i;

export function isChoice(f: ResolverField): boolean {
  return (f.fieldType === 'select' || f.fieldType === 'radio') && Array.isArray(f.options) && f.options.length > 0;
}

/** Fit a free-text answer to one of the options. Null unless exactly one option fits. */
function fitOption(answer: string, options: string[]): string | null {
  const na = normalizeQuestion(answer);
  if (!na) return null;
  const exact = options.filter((o) => o.trim().toLowerCase() === answer.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  const norm = options.filter((o) => normalizeQuestion(o) === na);
  if (norm.length === 1) return norm[0];
  const ta = tokens(na);
  const sub = options.filter((o) => {
    const to = tokens(normalizeQuestion(o));
    if (!to.size) return false;
    const [small, big] = ta.size <= to.size ? [ta, to] : [to, ta];
    return [...small].every((t) => big.has(t));
  });
  return sub.length === 1 ? sub[0] : null;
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
  if (isChoice(f)) return fitOption(answer, f.options!);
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

export function countryInLabel(norm: string): string | null {
  // Longest names first so "united states of america" beats "us".
  const names = Object.keys(COUNTRY_CODES).sort((a, b) => b.length - a.length);
  for (const n of names) {
    if (new RegExp(`(^| )${n}( |$)`).test(norm)) return COUNTRY_CODES[n];
  }
  return null;
}

function authorizedFor(profile: ResolverProfile, code: string | null): boolean | null {
  if (!code) return null;
  const wa = profile.workAuthorization;
  if (!wa || typeof wa !== 'object') return null;
  const status = (wa as Record<string, unknown>)[code];
  if (status === 'citizen' || status === 'permanent_resident' || status === 'work_visa') return true;
  if (status === 'needs_sponsorship') return false;
  return null;
}

function isoDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/** Pick the option whose numeric range contains n ("3-5 years", "5+", "less than 2", "4"). */
function fitNumberRange(n: number, options: string[]): string | null {
  const hits = options.filter((o) => {
    const s = o.toLowerCase();
    const nums = (s.match(/\d+/g) ?? []).map(Number);
    if (!nums.length) return false;
    if (/less than|under|<|fewer/.test(s)) return n < nums[0];
    if (/\+|or more|more than|over|at least|>/.test(s)) return /more than|over|>/.test(s) ? n > nums[0] : n >= nums[0];
    if (nums.length >= 2) return n >= nums[0] && n <= nums[1];
    return n === nums[0];
  });
  return hits.length === 1 ? hits[0] : null;
}

// ------------------------------------------------------------------ canonical answer categories
// Shared by the resolver (profile rules) and the Inbox (which writes a one-time answer back to the profile).
export const RE_WORK_AUTH = /\bauthori[sz]ed\b.*\bwork\b|\b(legally|eligible|right)\b.*\bwork\b|\bwork\b.*\b(authori[sz]ation|permit)\b/;
export const RE_SPONSOR = /\bsponsor/;
export const RE_RELOCATE = /\brelocat/;
export const RE_NOTICE = /\bnotice\b/;
export const RE_START_DATE = /\b(start date|earliest start|available to start|when can you start|availability date|date available)\b/;
const RE_LATE_A = /\boverlap\w*|\b(night|evening|late|overnight) (shifts?|hours)\b|\bshifts?\b|\bwork(ing)? (late|nights?|evenings?)\b|\b(us|north american|pst|est|pacific|eastern) (business |working |office )?hours\b|\boff hours\b/;
const RE_LATE_B = /\b(us|u s|pst|pt|est|et|cst|pacific|eastern|central|time ?zones?|north america\w*|overseas|onshore|hours|shifts?)\b/;
const RE_PRIVACY = /\bprivacy (notices?|policy|policies|statement)\b|\b(candidate|applicant|recruitment) privacy\b|\bdata protection\b/;
const RE_ACK = /\backnowledg|\bi have read\b|\bread and (understood|agree)|\bunderstand\b/;

export const isLateHoursQuestion = (n: string) => RE_LATE_A.test(n) && RE_LATE_B.test(n);
export const isPrivacyAck = (n: string) => RE_PRIVACY.test(n) && RE_ACK.test(n);
/** "without sponsorship", "do not require sponsorship": the Yes/No meaning is inverted. */
export const isSponsorNegated = (n: string) => /\b(without|not (?:require|need)|no need|don t (?:require|need)|do not (?:require|need))\b.*\bsponsor|\bsponsor\w*\b.*\b(not (?:required|needed)|no need)\b/.test(n);

export type AnswerCategory =
  | 'privacy_ack' | 'work_authorization' | 'sponsorship' | 'relocation' | 'late_hours' | 'notice_period' | 'start_date';

/** Which canonical, user-level fact a question asks for (null for company-specific or other questions). */
export function detectAnswerCategory(label: string | null | undefined, key?: string | null): AnswerCategory | null {
  const n = questionIdentity(label, key);
  if (!n || eeoCategory(n)) return null;
  if (isPrivacyAck(n)) return 'privacy_ack';
  if (RE_WORK_AUTH.test(n)) return 'work_authorization';
  if (RE_SPONSOR.test(n)) return 'sponsorship';
  if (RE_RELOCATE.test(n)) return 'relocation';
  if (isLateHoursQuestion(n)) return 'late_hours';
  if (RE_NOTICE.test(n)) return 'notice_period';
  if (RE_START_DATE.test(n)) return 'start_date';
  return null;
}

export function eeoCategory(n: string): string | null {
  if (/\b(hispanic|latino|latinx)\b/.test(n)) return 'hispanic';
  if (/\bsexual orientation\b|\blgbtq/.test(n)) return 'orientation';
  if (/\btransgender\b/.test(n)) return 'transgender';
  if (/\bveteran\b|\bmilitary\b/.test(n)) return 'veteran';
  if (/\bdisabilit/.test(n)) return 'disability';
  if (/\b(race|ethnic\w*)\b/.test(n)) return 'race';
  if (/\bgender\b|\bsex\b|\bidentify as\b|\bpronouns?\b/.test(n)) return 'gender';
  if (/\b(eeo|equal opportunity|voluntary self identification)\b/.test(n)) return 'eeo';
  return null;
}

function resolveEeo(cat: string, f: ResolverField, p: ResolverProfile): ResolvedAnswer | null {
  if (f.fieldType === 'file') return null;
  if (p.eeoOptIn && p.eeo && typeof p.eeo === 'object') {
    const v = (p.eeo as Record<string, unknown>)[cat];
    if (typeof v === 'string' && v.trim()) {
      const a = conform(v, f);
      if (a) return { answer: a, source: 'profile', confidence: 0.9 };
    }
  }
  if (isChoice(f)) {
    const hit = f.options!.filter((o) => DECLINE_RE.test(o));
    return hit.length >= 1 ? { answer: hit[0], source: 'eeo_decline', confidence: 0.9 } : null;
  }
  if (f.fieldType === 'checkbox') return null;
  if (/\bpronouns?\b/.test(normalizeQuestion(f.label))) return null;
  return { answer: 'Decline to self-identify', source: 'eeo_decline', confidence: 0.85 };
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

  if (/\bpronouns?\b/.test(n)) return null;
  if (/\b(how did you (hear|find)|where did you (hear|find)|referral source|source of application)\b/.test(n)) return null;

  if (RE_WORK_AUTH.test(n)) {
    const code = countryInLabel(n) ?? countryCode(p.country);
    const auth = authorizedFor(p, code);
    if (auth === null) return null;
    if (RE_SPONSOR.test(n)) {
      // "authorized to work without sponsorship?"
      if (!auth || p.requiresSponsorship === null || p.requiresSponsorship === undefined) return null;
      return yesNo(!p.requiresSponsorship, f);
    }
    return yesNo(auth, f);
  }
  if (RE_SPONSOR.test(n)) {
    if (p.requiresSponsorship === null || p.requiresSponsorship === undefined) return null;
    return yesNo(isSponsorNegated(n) ? !p.requiresSponsorship : p.requiresSponsorship, f);
  }
  if (RE_RELOCATE.test(n)) return yesNo(p.willingToRelocate, f);
  if (isLateHoursQuestion(n)) {
    const v = extraFlag(p, 'lateHoursOk');
    return v === undefined ? undefined : yesNo(v, f);
  }

  if (/\b(salary|compensation|pay)\b.*\b(expect\w*|desired|requirement\w*|range)\b|\bexpected (salary|compensation|pay)\b|\bdesired (salary|compensation)\b|\bsalary\b/.test(n)) {
    if (p.salaryExpectation === null || p.salaryExpectation === undefined) return null;
    if (isChoice(f)) return fitNumberRange(p.salaryExpectation, f.options!);
    if (f.fieldType === 'number') return String(p.salaryExpectation);
    const per = p.salaryPeriod && p.salaryPeriod !== 'year' ? ` per ${p.salaryPeriod}` : '';
    return `${p.salaryExpectation} ${p.salaryCurrency || 'USD'}${per}`;
  }
  if (RE_NOTICE.test(n)) {
    if (p.noticePeriodDays === null || p.noticePeriodDays === undefined) return null;
    if (isChoice(f)) return fitNumberRange(p.noticePeriodDays, f.options!);
    if (f.fieldType === 'number') return String(p.noticePeriodDays);
    return p.noticePeriodDays === 0 ? 'Immediately' : `${p.noticePeriodDays} days`;
  }
  if (RE_START_DATE.test(n)) {
    return isoDate(p.earliestStartDate);
  }
  if (/\byears\b.*\bexperience\b|\bexperience\b.*\byears\b|\bhow many years\b/.test(n)) {
    if (p.yearsExperience === null || p.yearsExperience === undefined) return null;
    if (isChoice(f)) return fitNumberRange(p.yearsExperience, f.options!);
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
      const nq = normalizeQuestion(e.question);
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

/**
 * Signing or agreeing on the candidate's behalf (NDAs, e-signatures, "type your full name to agree",
 * certifications). Never answered automatically by any rule, the Q&A bank or the LLM: the person must
 * do it themselves. Factual questions such as "Are you subject to a non-compete agreement?" are not
 * matched. (A privacy-notice acknowledgement is handled separately, by explicit standing consent.)
 */
export const SIGNING_RE =
  /(indicate your agreement|by typing your (full |legal )?name|type your (full |legal )?name (to|as|below)|electronic signature|\bsignature\b|\be-?sign|\bsign (here|below)|\bi agree\b|\bi certify\b|\bi attest\b|\bi hereby\b|review the nda|non[- ]disclosure agreement|\bnda\b)/i;

export const isSigningQuestion = (label: string | null | undefined): boolean => SIGNING_RE.test(label ?? '');

/**
 * One-time answers are scoped to a single application (signatures / NDA agreements): never banked, never
 * written to the profile, never reused for another application. Stored as `{ [fieldKey]: answer, ["q:" + normalized label]: answer }`.
 */
export type OneTimeAnswers = Record<string, string>;

export function oneTimeLookup(map: unknown, key: string | undefined, label: string | undefined): string | null {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const m = map as Record<string, unknown>;
  const byKey = key ? m[key] : undefined;
  if (typeof byKey === 'string' && byKey.trim()) return byKey.trim();
  const n = normalizeQuestion(label ?? '');
  const byLabel = n ? m[`q:${n}`] : undefined;
  return typeof byLabel === 'string' && byLabel.trim() ? byLabel.trim() : null;
}

export function oneTimeEntries(key: string, label: string, answer: string): OneTimeAnswers {
  const n = normalizeQuestion(label);
  return { [key]: answer, ...(n ? { [`q:${n}`]: answer } : {}) };
}

export function resolveAnswer(
  field: ResolverField,
  profile: ResolverProfile,
  qaEntries: ResolverQAEntry[],
  ctx?: Omit<DerivedContext, 'profile'>,
): ResolvedAnswer {
  if (field.fieldType === 'file') return NONE;
  if (SIGNING_RE.test(field.label ?? '')) return NONE;
  const n = questionIdentity(field.label, field.key);
  if (!n) return NONE;

  // 1. EEO / demographic: opt-in profile answer, else decline. Never the Q&A bank, never derived.
  const cat = eeoCategory(n);
  if (cat) return resolveEeo(cat, field, profile) ?? NONE;

  // 2. Derived from evidence (work history, location, resume tech, standing consent).
  const d = deriveAnswer(field, n, { ...ctx, profile });
  if (d?.answer) return { answer: d.answer, source: 'derived', confidence: 0.85, basis: d.basis };

  // 3. Deterministic profile rules (skipped when a derived rule claimed the question but had no evidence).
  if (!d?.block && field.fieldType !== 'checkbox') {
    const v = fromProfile(n, field, profile);
    if (typeof v === 'string') {
      const a = conform(v, field);
      if (a) return { answer: a, source: 'profile', confidence: 0.95 };
    }
  }
  // 4. The user's own earlier answers.
  return fromQA(n, field, qaEntries) ?? NONE;
}
