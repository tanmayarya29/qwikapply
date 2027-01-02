/**
 * Deterministic answer resolution for application-form fields.
 * Pure: no I/O. Rule of thumb: return null when unsure, a wrong answer is worse than asking.
 */

import { PAY_PLACE_RE, payPlace } from './pay-abroad';
import { matchChoices } from '../../common/form-rules/multi-choice';
import { matchDaysOption, matchNumberOption, matchOption } from '../../common/form-rules/option-match';
import { NUMBER_WORDS } from '../../common/form-rules/number-words';
import { cleanQuestionText, notAQuestion } from '../../common/form-rules/question-text';
import { isUserOnly, onlyPromises } from '../../common/form-rules/user-only';
import { countriesIn } from '../matching/places';
import { asksWorkedThere, deriveAnswer, fallbackAnswer, isAbroad, yearsSinceDegree } from './derived-answers';
import type { DerivedContext } from './derived-answers';

export type FieldType =
  | 'text' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file'
  | 'email' | 'tel' | 'url' | 'number' | 'date';

export interface ResolverField {
  key: string;
  label: string;
  fieldType: FieldType;
  options?: string[];
  /** Takes several of its options: the answer has one per line. */
  multiple?: boolean;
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
    .replace(/(?<=\s)&(?=\s)/g, 'and')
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
  return sameMeaning(normalizeQuestion(cleanQuestionText(label)) || normalizeKey(key ?? ''));
}

const FILLER = '(?:what|whats|s|is|are|the|your|you|please|provide|enter|state|share|tell|us|for|this|role|position|current|home|primary|residence|of|and|or)';
const POSTAL_CODE = new RegExp(`^(?:${FILLER} )*(?:zip|postal|zip postal|postal zip|zip or postal)(?: code)?(?: ${FILLER})*$`);
const EXPECTED_PAY = new RegExp(`^(?:${FILLER} )*(?:expected (?:salary|pay)|desired (?:salary|pay)|(?:salary|pay) expectations?)(?: ${FILLER})*$`);
const HEARD_CANON = /^(?:how (?:did|d)|where (?:did|have)) you (?:first |initially )?(?:hear|heard|find|find out|learn|learned|come across) (?:about(?: (?:us|this|the|our))?(?: [a-z0-9]+){0,3}|(?:this|the|our) (?:job|role|position|opening|opportunity|company))$/;
const SERVING_NOTICE_CANON = /^(?:if (?:you (?:are|re) )?(?:currently |presently )?employed )?(?:are you )?(?:currently |presently )?(?:serving|on)(?: (?:your|a))? notice(?: period)?$/;
const NOTICE_CANON = new RegExp(`^(?:${FILLER} )*(?:official |standard |total |applicable )?notice period(?: ${FILLER})*$`);
const ENGLISH_FLUENCY_CANON = /^(?:are you )?(?:fluent|proficient)(?: and able to conduct business)? in(?: the)? english(?: language)?(?: both)?(?: spoken and written| written and spoken)?$/;
const PAY_MODIFIERS: [string, RegExp][] = [
  ['fixed', /\bfixed\b/],
  ['base', /\bbase\b/],
  ['gross', /\bgross\b/],
  ['net', /\bnet\b/],
  ['bonus', /\bbonus\b/],
  ['equity', /\b(?:equity|esops?|rsu)\b/],
  ['total', /\b(?:total|overall|variable|tc)\b/],
  ['monthly', /\bmonth(?:ly)?\b/],
  ['hourly', /\bhour(?:ly)?\b/],
  ['lpa', /\b(?:lpa|lakhs?)\b/],
  ['inr', /\b(?:inr|rupees?|rs)\b/],
  ['usd', /\busd\b/],
  ['eur', /\b(?:eur|euros?)\b/],
  ['gbp', /\bgbp\b/],
];
const CURRENT_PAY_CANON = /^(?:(?:what|whats|is|are|the|your|please|provide|enter|state|share|tell|us|in|of|for|a|an|as|e|g|annual|yearly|per|annum|fixed|total|overall|variable|ctc|salary|compensation|pay|base|lpa|lakhs?|inr|rupees?|rs|usd|eur|gbp|monthly|hourly|gross|net|drawn|present|current|last|recent|previous|full|amount|example|\d+) )+$/;
const EXPECTED_PAY_SYN_CANON = /^(?:(?:what|whats|is|are|the|your|please|provide|enter|state|share|tell|us|in|of|for|a|an|as|e|g|annual|yearly|per|annum|fixed|total|overall|variable|expected|desired|expectations?|ctc|salary|compensation|pay|base|lpa|lakhs?|inr|rupees?|rs|usd|eur|gbp|monthly|hourly|gross|net|full|amount|example|\d+) )+$/;

function payModifiers(s: string): string {
  return PAY_MODIFIERS.filter(([, re]) => re.test(s)).map(([k]) => k).join(' ');
}

/**
 * One wording for questions that every company asks in its own words. Only when nothing else is in the question: pay per
 * month, pay now, or total compensation is something else and stays as it is.
 */
function sameMeaning(n: string): string {
  if (POSTAL_CODE.test(n)) return 'postal code';
  if (HEARD_CANON.test(n) && !/\b(?:if|specify|referr\w*|name|explain|describe)\b/.test(n)) return 'how did you hear about this job';
  if (SERVING_NOTICE_CANON.test(n)) return 'serving notice period';
  if (NOTICE_CANON.test(n) && !/\b(?:days?|weeks?|months?|serving|date|buyout)\b/.test(n)) return 'notice period';
  if (ENGLISH_FLUENCY_CANON.test(n)) return 'fluent in english';
  const [, asked, place] = /^(.*?)( job in .+)?$/.exec(n) ?? [];
  if (asked && !/\bcurrent\b/.test(asked) && EXPECTED_PAY.test(asked)) return `salary expectations${place ?? ''}`;
  if (asked && /\b(?:current|present|drawn|last)\b/.test(asked) && !/\b(?:expect\w*|desired|and|or)\b/.test(asked) && /\b(?:ctc|salary|compensation|pay)\b/.test(asked) && CURRENT_PAY_CANON.test(`${asked} `)) {
    const mods = payModifiers(asked);
    return `current salary${mods ? ` ${mods}` : ''}${place ?? ''}`;
  }
  if (asked && /\b(?:expect\w*|desired)\b/.test(asked) && !/\b(?:current|present|and|or)\b/.test(asked) && /\b(?:ctc|salary|compensation|pay)\b/.test(asked) && EXPECTED_PAY_SYN_CANON.test(`${asked} `)) {
    const mods = payModifiers(asked);
    return `salary expectations${mods ? ` ${mods}` : ''}${place ?? ''}`;
  }
  return n;
}

const STOP_WORDS = new Set(
  ('what whats is are was were the your you a an please provide enter state share tell us of to for and or '
    + 'do does did can could would will shall have has had if in on at this that these those be been being '
    + 'about with by as currently presently employed also any our my me from per').split(' '),
);

const TOKEN_SYNONYMS: Record<string, string> = {
  ctc: 'salary', compensation: 'salary', pay: 'salary',
  annual: 'yearly', annum: 'yearly',
  lakhs: 'lpa', lakh: 'lpa',
  role: 'job', position: 'job', opening: 'job', opportunity: 'job',
  organisation: 'company', organization: 'company', employer: 'company',
  fluent: 'fluent', proficiency: 'fluent', proficient: 'fluent',
};

function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter(Boolean));
}

function contentTokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const raw of s.split(' ')) {
    if (!raw || STOP_WORDS.has(raw)) continue;
    out.add(TOKEN_SYNONYMS[raw] ?? raw);
  }
  return out;
}

function setJaccard(ta: Set<string>, tb: Set<string>): number {
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

function sharedCount(ta: Set<string>, tb: Set<string>): number {
  let n = 0;
  for (const t of ta) if (tb.has(t)) n++;
  return n;
}

function jaccard(a: string, b: string): number {
  return setJaccard(tokens(a), tokens(b));
}

const CURRENCY_TOKENS = /\b(?:inr|rupees?|rs|usd|eur|euros?|gbp|sgd|aed|cad|aud)\b/g;
const QUALIFIER_GROUPS: RegExp[] = [
  /\b(?:not|never)\b/,
  /\b(?:current|present|previous|prior|last|drawn)\b/,
  /\b(?:expected|expectations?|desired|future)\b/,
  /\bfixed\b/,
  /\bbase\b/,
  /\bgross\b/,
  /\bnet\b/,
  /\bbonus\b/,
  /\b(?:equity|esops?|rsu)\b/,
  /\b(?:total|overall|variable|tc)\b/,
  /\bmonth(?:ly)?\b/,
  /\bhour(?:ly)?\b/,
  /\b(?:serving|serve)\b/,
];

function sameQualifiers(a: string, b: string): boolean {
  for (const re of QUALIFIER_GROUPS) if (re.test(a) !== re.test(b)) return false;
  const ca = new Set(a.match(CURRENCY_TOKENS) ?? []);
  const cb = new Set(b.match(CURRENCY_TOKENS) ?? []);
  if (ca.size && cb.size && ![...ca].some((c) => cb.has(c))) return false;
  const la = /\b(?:lpa|lakhs?)\b/.test(a);
  const lb = /\b(?:lpa|lakhs?)\b/.test(b);
  if (la !== lb) return false;
  return true;
}

const NEGATION = /\b(?:not|never|without|cannot)\b/;
const numbersIn = (s: string) => s.split(' ').map((w) => (NUMBER_WORDS.indexOf(w) > 0 ? String(NUMBER_WORDS.indexOf(w)) : w)).filter((w) => /^\d/.test(w)).sort().join(' ');

/**
 * Nearly the same words, but another question: "3 days a week" and "5 days a week", "with Java" and "with Python",
 * "relocate to Berlin" and "relocate to Dubai". An answer to one is no answer to the other, however alike they look.
 */
function asksAnother(a: string, b: string): boolean {
  if (numbersIn(a) !== numbersIn(b) || NEGATION.test(a) !== NEGATION.test(b)) return true;
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  return [...ta].some((t) => !tb.has(t)) && [...tb].some((t) => !ta.has(t));
}

export const YES_RE = /^(yes|true|y)\b/i;
export const NO_RE = /^(no|false|n)\b/i;
const NA_RE = /^n\/?a$/i;

export function isChoice(f: ResolverField): boolean {
  return (f.fieldType === 'select' || f.fieldType === 'radio') && Array.isArray(f.options) && f.options.length > 0;
}

/** One choice from a list, or Ashby's pair of Yes and No buttons. A lone box to tick is neither. */
export const isChoiceOrButtons = (f: ResolverField): boolean => isChoice(f) || (f.fieldType === 'checkbox' && f.options?.length === 2);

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
  if (isChoice(f)) return matchChoices(answer, f.options!, f.multiple);
  return answer;
}

const COUNTRY_CODES: Record<string, string> = {
  'united states': 'US', 'united states of america': 'US', usa: 'US', us: 'US', america: 'US',
  canada: 'CA', 'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', england: 'GB',
  india: 'IN', germany: 'DE', france: 'FR', australia: 'AU', netherlands: 'NL', ireland: 'IE',
  singapore: 'SG', spain: 'ES', italy: 'IT', brazil: 'BR', mexico: 'MX', 'new zealand': 'NZ',
  switzerland: 'CH', sweden: 'SE', poland: 'PL', japan: 'JP', 'united arab emirates': 'AE', uae: 'AE',
};

const ISO_COUNTRY_CODES = new Set([
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ',
  'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ',
  'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET',
  'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY',
  'HK', 'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT',
  'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
  'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY',
  'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ',
  'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM',
  'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ',
  'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ',
  'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
]);

export function countryCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.trim();
  if (/^[A-Za-z]{2}$/.test(t)) {
    const upper = t.toUpperCase();
    return ISO_COUNTRY_CODES.has(upper) ? upper : null;
  }
  return COUNTRY_CODES[normalizeQuestion(t)] ?? null;
}

function isoDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ canonical answer categories
// Shared by the resolver (profile rules) and the Inbox (which writes a one-time answer back to the profile).
/** Whether the user would move. Needing to move, or needing help with it, is a different question. */
const RE_NEEDS_MOVE = /\b(?:need|needs|require)\b (?:\w+ ){0,3}relocat/;
const RE_MOVE_HELP = /\brelocation (?:assistance|support|package|allowance|bonus)\b/;
const RE_WOULD_MOVE = /\b(?:willing|open|able|ready|happy|comfortable|interested|planning|prepared|consider\w*)\b/;
export const isRelocationQuestion = (n: string) =>
  /\brelocat/.test(n) && !RE_NEEDS_MOVE.test(n) && (!RE_MOVE_HELP.test(n) || RE_WOULD_MOVE.test(n));
function whyCanon(n: string): string | null {
  const m = /^(?:why (?:do you want to (?:work|join)|would you like to (?:work|join)|are you interested in(?: working)?|join)(?: (?:at|for|with))?|what (?:excites|interests|attracts|motivates|draws) you(?: most)? (?:about|to)(?: working)?(?: (?:at|for|with))?|why)\s+([a-z0-9][a-z0-9 &]{0,40})$/.exec(n);
  const co = m?.[1]?.trim();
  if (!co || co.split(' ').length > 3) return null;
  if (/^(?:us|here|this|our|the|this company|this role|this job|this position|the company|the team)$/.test(co)) return null;
  return `why ${co}`;
}

/**
 * Symmetric 0..1 similarity between two questions for Inbox grouping and batch-settling.
 * Honors canonical identities, qualifier safety (current vs expected, fixed vs total, etc.),
 * and never merges questions naming different companies.
 */
export function questionSimilarity(a: string, b: string, companyA?: string | null, companyB?: string | null): number {
  const na = questionIdentity(a, null);
  const nb = questionIdentity(b, null);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const wa = whyCanon(na);
  const wb = whyCanon(nb);
  if (wa && wb) return wa === wb ? 1 : 0;
  const ca = normalizeQuestion(companyA ?? '');
  const cb = normalizeQuestion(companyB ?? '');
  if (ca && cb && ca !== cb && (` ${na} `.includes(` ${ca} `) || ` ${nb} `.includes(` ${cb} `))) return 0;
  if (!sameQualifiers(na, nb) || asksAnother(na, nb)) return 0;
  const raw = jaccard(na, nb);
  const ta = contentTokens(na);
  const tb = contentTokens(nb);
  if (sharedCount(ta, tb) >= 2) {
    const cs = setJaccard(ta, tb);
    if (cs > raw) return cs;
  }
  return raw;
}

export const RE_SERVING_NOTICE = /\b(?:serving|serve)\b.*\bnotice\b|\bon (?:your )?notice period\b/;
export const RE_NOTICE = /\bnotice period\b|\bnotice\b.*\b(?:days?|weeks?|months?|give|serve|required)\b|\b(?:how much|your|current) notice\b|^notice$|\bhow (?:soon|quickly) (?:are|can|could|would|will) you (?:\w+ ){0,3}(?:join|start)\b|\bwhen (?:can|could|would|will|are) you (?:\w+ ){0,3}(?:join|available to join)\b(?! (?:a|an|the|our|us for) (?:\w+ )?(?:call|meeting|interview))|\bjoining (?:time|availability|timeline)\b/;
export const RE_START_DATE = /\b(start date|earliest start|available to start|when can you start|availability date|date available)\b/;
const RE_LATE_A = /\boverlap\w*|\b(night|evening|late|overnight) (shifts?|hours)\b|\bshifts?\b|\bwork(ing)? (late|nights?|evenings?)\b|\b(us|north american|pst|est|pacific|eastern) (business |working |office )?hours\b|\boff hours\b/;
const RE_LATE_B = /\b(us|u s|pst|pt|est|et|cst|pacific|eastern|central|time ?zones?|north america\w*|overseas|onshore|hours|shifts?)\b/;

/** Late hours are not a weekend rota or being on call. */
export const RE_ROUND_THE_CLOCK = /\b24 ?x? ?7\b|\bon ?call\b|\bweekends?\b|\bround the clock\b/;
export const isLateHoursQuestion = (n: string) => RE_LATE_A.test(n) && RE_LATE_B.test(n) && !RE_ROUND_THE_CLOCK.test(n);

export type AnswerCategory =
  | 'relocation' | 'late_hours' | 'notice_period' | 'start_date';

/** Which canonical, user-level fact a question asks for (null for company-specific or other questions). */
export function detectAnswerCategory(label: string | null | undefined, key?: string | null): AnswerCategory | null {
  const n = questionIdentity(label, key);
  if (!n || isUserOnly(label, key)) return null;
  if (isRelocationQuestion(n)) return 'relocation';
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

const BARE_RE = /^(?:yes|no)$/i;
const OPEN_RE = /\b(?:why|what|how|when|where|which|who|describe|explain|elaborate|tell us|share|specify|provide|list)\b/i;

/** A question a bare "Yes" or "No" does not answer: "Why do you want to work here?", "If you chose Other, please specify". */
export function wantsMoreThanYesNo(label: string): boolean {
  const n = normalizeQuestion(label);
  return /^if (?:so|yes|other|you (?:answered|chose|selected))\b/.test(n) || OPEN_RE.test(n.split(/\bif (?:so|yes)\b/)[0]);
}

const ASKS_FOR_TEXT = /\b(?:describe|explain|walk us|example of|share an example|give an example|in detail|tell us (?:about|one|how|why)|what worked)\b|^why\b|\bwhy (?:do|are|would|did) you\b|\b(?:what|which) (?:attract|excite|interest|motivat|draw|drew)\w*|\bwhat (?:is|has been) your experience\b|^(?:your )?experience (?:with|in)\b/;
/** A few words can be a full answer to these. */
const SHORT_IS_FINE = /^if\b|\bif (?:any|applicable|yes|so|not)\b|\baccommodat\w*|\banything else\b|\b(?:location|based|notice|salary|date|name|pronouns?|one word|hear|heard)\b/;
/** "Do any relatives of yours work here?", with nothing after it that asks to say more. */
function takesYesNo(question: string): boolean {
  const parts = question.toLowerCase().split(/[.?!:;,()]+/).map(normalizeQuestion).filter(Boolean);
  return parts.some((s) => /^(?:do|does|did|have|has|are|is|was|were|may|will|would) /.test(s))
    && !parts.some((s) => /^(?:please |and )?(?:if (?:so|yes)|describe|explain|elaborate|specify|tell us|walk us|share|give|provide|list|how|what|why|which)\b/.test(s));
}
/** "Please share my resume with partners.", "We understand if you used AI.": a statement to say yes or no to. */
function isStatement(question: string): boolean {
  if (question.includes('?')) return false;
  const parts = question.toLowerCase().split(/[.!:;\n]+/).map(normalizeQuestion).filter(Boolean);
  return parts.some((s) => /^(?:i|we|at|by) /.test(s) || /^please (?:share|send|keep|contact) (?:me|my)\b/.test(s))
    && !parts.some((s) => /^(?:please )?(?:describe|explain|elaborate|specify|tell|walk|list|provide|give|how|what|why|which|share (?!my\b))/.test(s));
}
const PLACE_IS_OPEN = /^(?:anywhere|any|remote(?:ly)?|flexible)$/;

/**
 * An answer that says too little for what is asked, such as "agents" to "Describe your experience with...". It is not
 * used on a form, and the user is asked again.
 */
export function saysTooLittle(question: string, answer: string): boolean {
  const n = normalizeQuestion(question);
  const a = normalizeQuestion(answer);
  if (!a || /https?:\/\/|\bwww\./i.test(answer)) return false;
  if (BARE_RE.test(a) && (takesYesNo(question) || isStatement(question))) return false;
  if (BARE_RE.test(a) && wantsMoreThanYesNo(question)) return true;
  if (a === 'yes' && /\bif (?:so|yes)\b(?: please)? (?:name|which|what|where|when|who|how|describe|explain|specify|list|share|tell|provide|give)\b/.test(n)) return true;
  if (/^where\b.*\bwork\w* from\b/.test(n) && PLACE_IS_OPEN.test(a)) return true;
  if (/\bhow many years (?:\w+ ){0,4}each\b/.test(n) && /^(?:yes )?\d+(?: \d+)?(?: years?)?$/.test(a)) return true;
  if (/\b\d{2,} words\b/.test(n) && a.split(' ').length < 4) return true;
  return ASKS_FOR_TEXT.test(n) && !SHORT_IS_FINE.test(n) && a.split(' ').length < 4;
}

const isBareForOpen = (answer: string, f: ResolverField) =>
  (f.fieldType === 'text' || f.fieldType === 'textarea') && BARE_RE.test(answer.trim()) && wantsMoreThanYesNo(f.label);

/** Follow-ups to something we did not say ("If you were referred...", "If located in the US..."): never ours to fill. */
const FOLLOW_UP_RE = /^if (?:so|yes|other|located|you (?:were|answered|chose|choose|selected|select|indicated|ticked|are presently|have (?:previously )?worked))\b/;

const asksYesNo = (f: ResolverField) => /(?:^|[.?!:]\s*)(?:are|do|have|will|would|can|could) you\b/i.test(f.label.trim());

const LIVES_THERE = /\bI(?:['’]m| am)? (?:already |currently )*(?:live|reside|based|located)\b/i;
const WOULD_MOVE = /\b(?:willing|open|happy|able) to relocat|\bwill relocate\b/i;
const WOULD_NOT_MOVE = /\bnot (?:willing|open|plan\w*|able|relocat)|\bwill not\b|\bunwilling\b|\bcannot\b|\bcan['’]?t\b/i;

function relocation(n: string, f: ResolverField, p: ResolverProfile): string | null | undefined {
  const willing = p.willingToRelocate;
  // "Based in or willing to relocate to X": not willing to move says nothing about where the user lives.
  if (willing === false && /\b(?:based|located|living|residing) in or\b/.test(n)) return undefined;
  // Being willing to move is not a plan to.
  const plans = /\bplan\w* (?:to|on) relocat/.test(n);
  if (plans && !isChoice(f)) return null;
  const picked = yesNo(willing, f);
  if (!isChoice(f) || !willing) return picked;
  // "Yes, I live in Canada" is a statement about where the user lives, not about moving.
  if (picked && !plans && !LIVES_THERE.test(picked)) return picked;
  const moves = f.options!.filter((o) => WOULD_MOVE.test(o) && !WOULD_NOT_MOVE.test(o));
  return moves.length === 1 ? moves[0] : null;
}

const CURRENCIES: [string, RegExp][] = [
  ['USD', /\bUSD\b|(?<![A-Z])\$/], ['EUR', /\bEUR\b|€|\beuros?\b/i], ['GBP', /\bGBP\b|£/], ['INR', /\bINR\b|₹|\brupees?\b|\blpa\b|\blakhs?\b/i],
  ['SGD', /\bSGD\b|S\$/], ['AED', /\bAED\b/], ['MYR', /\bMYR\b/], ['AUD', /\bAUD\b|A\$/], ['CAD', /\bCAD\b|C\$/], ['CHF', /\bCHF\b/],
  ['JPY', /\bJPY\b|¥/], ['PLN', /\bPLN\b|\bzloty\b/i], ['BRL', /\bBRL\b|R\$/], ['SEK', /\bSEK\b/], ['SAR', /\bSAR\b/],
];

/** Does the text say which currency it means? */
export const namesCurrency = (text: string): boolean => CURRENCIES.some(([, re]) => re.test(text));

const PAY = '(?:salary|compensation|pay|ctc|package)';
const RE_EXPECTED = /\b(?:expect\w*|desired|requirements?|looking for|next role)\b/;
const RE_PAST_PAY = new RegExp(`\\b(?:current|currently|present|last|recent|previous|drawn|existing)\\b.*\\b${PAY}\\b`);
const RE_BOTH_PAY = /\bcurrent\b(?: \w+){0,2} (?:and|or) (?:\w+ )?expected\b|\bcurrent expected\b/;
const RE_PAY = new RegExp(`\\b${PAY}\\b.*\\b(?:expect\\w*|desired|requirement\\w*|range)\\b|\\b(?:expected|desired) ${PAY}\\b|\\bsalary\\b`);

function extraNumber(p: ResolverProfile, key: string): number | null {
  const e = p.extra;
  if (!e || typeof e !== 'object') return null;
  const raw = (e as Record<string, unknown>)[key];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.replace(/,/g, '').trim()) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatPay(amount: number, n: string, f: ResolverField, p: ResolverProfile, abroad: boolean): string | null {
  const period = p.salaryPeriod || 'year';
  const asked = /\bmonth(?:ly)?\b/.test(n) ? 'month' : /\bhour(?:ly)?\b/.test(n) ? 'hour' : /\b(?:annual(?:ly)?|year(?:ly)?)\b/.test(n) ? 'year' : null;
  if (asked && asked !== period) return null;
  const currency = p.salaryCurrency || 'USD';
  const shown = [f.label, ...(isChoice(f) ? f.options! : [])].join(' ');
  const named = CURRENCIES.filter(([, re]) => re.test(shown)).map(([code]) => code);
  if (named.length ? !named.includes(currency) : abroad) return null; // a rupee figure is no answer to a job in London
  // "25 - 30 LPA" counts in lakhs of rupees.
  const inLakhs = /\b(?:lpa|lakhs?)\b/i.test(shown);
  if (isChoice(f)) return matchNumberOption(inLakhs ? amount / 100_000 : amount, f.options!, { preferUpperOnBoundary: true });
  if (inLakhs) return f.fieldType === 'number' ? String(amount / 100_000) : `${amount / 100_000} LPA`;
  if (f.fieldType === 'number' || (named.length === 1 && /\bnumbers? only\b|\bonly (?:the )?numbers?\b/.test(n))) return String(amount);
  return `${amount} ${currency}${period !== 'year' ? ` per ${period}` : ''}`;
}

const RE_PAY_COMPONENT = /\b(?:bonus|stock|rsu|equity|esops?|variable|breakdown|split|component)\b/;
const RE_BASE_ONLY = /\b(?:fixed|base|basic)\b/;

function salary(n: string, f: ResolverField, p: ResolverProfile, abroad: boolean): string | null {
  // What the user earns now is not what they hope for.
  // "Does your expectation match the salary in the advert?" does not ask for a figure.
  if (/^(?:is|are|do|does|would|will|have)\b/.test(n)) return null;
  if (RE_BOTH_PAY.test(n)) return null;
  // Bonus / stock / RSU / breakdown questions must never receive a single total-CTC number.
  if (RE_PAY_COMPONENT.test(n) && !/\btotal\b/.test(n)) return null;
  if (RE_PAST_PAY.test(n) && !RE_EXPECTED.test(n)) {
    if (RE_BASE_ONLY.test(n) && !/\b(?:total|overall|variable)\b/.test(n)) {
      const base = extraNumber(p, 'currentBaseSalary');
      return base === null ? null : formatPay(base, n, f, p, abroad);
    }
    const current = extraNumber(p, 'currentSalary');
    return current === null ? null : formatPay(current, n, f, p, abroad);
  }
  if (p.salaryExpectation === null || p.salaryExpectation === undefined) return null;
  return formatPay(p.salaryExpectation, n, f, p, abroad);
}

/** Asks for a figure, now or hoped for. "Does the salary in the advert suit you?" does not. */
export const isPayQuestion = (n: string): boolean => (RE_PAY.test(n) || RE_PAST_PAY.test(n)) && !/^(?:is|are|do|does|would|will|have)\b/.test(n);

/**
 * A pay question on a job abroad, with the job's country and currency added, so that the user answers it in that
 * currency and the answer is kept for that country only. Any other question comes back as it is.
 */
export function withPayPlace<F extends { label: string; key: string; options?: unknown[] }>(f: F, job: { jobLocation?: string | null; jobCountries?: string[] } | undefined, homeCountry: string | null | undefined): F {
  if (PAY_PLACE_RE.test(f.label) || !isPayQuestion(questionIdentity(f.label, f.key))) return f;
  const place = payPlace(job ?? {}, homeCountry);
  return place ? { ...f, label: `${cleanQuestionText(f.label) || f.key} ${place.text}` } : f;
}

function noticePeriod(n: string, f: ResolverField, days: number | null | undefined, digitsOnly = false): string | null {
  if (days === null || days === undefined) return null;
  if (isChoice(f)) return matchDaysOption(days, f.options!);
  if (f.fieldType === 'number') {
    const unit = /\bmonths?\b/.test(n) ? 30 : /\bweeks?\b/.test(n) ? 7 : 1;
    return days % unit === 0 ? String(days / unit) : null;
  }
  if (digitsOnly) return String(days);
  return days === 0 ? 'Immediately' : `${days} days`;
}

const AT_LEAST = new RegExp(`\\b(?:at least|a minimum of|minimum of|minimum|more than|over) (\\d{1,2}|${NUMBER_WORDS.slice(1).join('|')})(?= years?\\b)`);

/** Words of a question about the whole career. Anything else names a field ("in people management"), which the total does not answer. */
const WHOLE_CAREER = new Set(
  ('how many years year yrs of total overall full part time professional professionally work working relevant industry experience do you have in a an the your '
    + 'what is number post college graduate graduation excluding exclude not including internship internships co op ops outside academia and or as software '
    + 'engineering engineer engineers development developer please enter select specify state currently current approximately had required optional role counting school exp').split(' '),
);
const isWholeCareer = (n: string) => n.split(' ').every((w) => WHOLE_CAREER.has(w));

const LIVES_WHERE = /^where (?:are|do) you (?:currently |presently )?(?:live|based|located|reside|residing)$/;

const OTHER_COUNTRY = /^(?:other|others|other countr(?:y|ies)|none of (?:the above|these)|somewhere else|elsewhere|rest of (?:the )?world)$/i;

/** The user's country, or "Other" on a list that has neither it nor a region it could be part of. */
function countryOption(country: string | null | undefined, options: string[]): string | null {
  if (!country) return null;
  const own = matchOption(country, options);
  if (own) return own;
  const other = options.filter((o) => OTHER_COUNTRY.test(o.trim()));
  const known = options.filter((o) => !other.includes(o) && countriesIn(o).size === 1);
  return other.length === 1 && known.length > 0 && known.length === options.length - 1 && !known.some((o) => countriesIn(o).has(country.trim().toLowerCase())) ? other[0] : null;
}

function fromProfile(n: string, f: ResolverField, p: ResolverProfile, ctx: Omit<DerivedContext, 'profile'> = {}): string | null | undefined {
  // Returns undefined when no rule matched, null when a rule matched but there is no usable answer.
  const full = [p.firstName, p.lastName].filter(Boolean).join(' ') || null;

  if (FOLLOW_UP_RE.test(n)) return undefined;
  if (/\b(how did you (hear|find)|where did you (hear|find)|referral source|source of application)\b/.test(n)) return null;

  if (isRelocationQuestion(n)) return relocation(n, f, p);
  if (isLateHoursQuestion(n)) {
    const v = extraFlag(p, 'lateHoursOk');
    return v === undefined ? undefined : yesNo(v, f);
  }

  if (RE_PAY.test(n) || RE_PAST_PAY.test(n)) return salary(n, f, p, isAbroad(ctx, p.country));
  if (RE_SERVING_NOTICE.test(n)) return undefined;
  if (/^if (?:you (?:are|re) )?available immediately\b/.test(n) && p.noticePeriodDays !== null && p.noticePeriodDays !== undefined && p.noticePeriodDays > 0 && (f.fieldType === 'text' || f.fieldType === 'textarea')) {
    return 'Not applicable';
  }
  if (RE_NOTICE.test(n)) return noticePeriod(n, f, p.noticePeriodDays, extraFlag(p, 'noticePeriodDigitsOnly') === true);
  if (RE_START_DATE.test(n)) {
    // The saved date goes stale: nobody can start in the past, or before their notice period ends.
    const saved = isoDate(p.earliestStartDate);
    const free = isoDate(new Date(Date.now() + (p.noticePeriodDays ?? 0) * 86_400_000))!;
    return saved && free > saved ? free : saved;
  }
  const least = AT_LEAST.exec(n);
  if (least && isChoiceOrButtons(f) && p.yearsExperience !== null && p.yearsExperience !== undefined && isWholeCareer(n.replace(AT_LEAST, ' ').replace(/\s+/g, ' ').trim())) {
    const wanted = Number(least[1]) || NUMBER_WORDS.indexOf(least[1]);
    if (p.yearsExperience < wanted) return yesNo(false, f);
    // "More than 4 years": four full years may be four and a bit.
    if (/\b(?:more than|over)\b/.test(least[0]) && p.yearsExperience === wanted) return null;
    // The total may count internships, so "full time" and "industry" also have to fit in the years since the degree.
    const since = /\b(?:full time|industry)\b/.test(n) ? yearsSinceDegree(ctx.facts) : Infinity;
    return since !== null && since >= wanted ? yesNo(true, f) : null;
  }
  if (/\byears\b.*\bexperience\b|\bexperience\b.*\byears\b|\bhow many years\b|^(?:total )?years? of exp(?:erience)?$/.test(n)) {
    const isExpQuestion = /\b(?:experience|exp)\b/.test(n) && !/\b(?:lived|residen\w*|visa|educat\w*|school|college|graduat\w*|age|old|notice|commit\w*|gap|unemploy\w*)\b/.test(n);
    const useTotal = extraFlag(p, 'useTotalExperienceForSkills') === true && isExpQuestion;
    if (asksYesNo(f) || (!useTotal && !isWholeCareer(n))) return undefined;
    if (p.yearsExperience === null || p.yearsExperience === undefined) return null;
    let years = p.yearsExperience;
    if (/\bpost (?:college|graduat\w*)\b|\b(?:excluding|outside|not (?:including|counting)) .*\b(?:internships?|academia|school)\b/.test(n)) {
      const since = yearsSinceDegree(ctx.facts);
      if (since === null) return undefined;
      years = Math.min(years, since);
    }
    if (isChoice(f)) return matchNumberOption(years, f.options!);
    return String(years);
  }

  // Someone else's details ("their full name", "your referrer's email", "legal name of your employer").
  if (/\b(?:their|referr\w*|manager s?|reference s?|emergency)\b/.test(n) || /\bname of (?:the |your )?(?:\w+ )?(?:employer|company|organi[sz]ation|business|university|college|school|institution)\b/.test(n)) return undefined;
  if (/\bfirst(?: name)?(?: and)? last\b|\bfull (?:legal )?name\b|\blegal name\b/.test(n)) return full;
  if (/\bfirst name\b|\bgiven name\b|^first$|\bpreferred (first )?name\b|\bname (?:(?:would )?you|you (?:would|d)) (?:prefer|like)\b/.test(n)) return p.firstName ?? null;
  if (/\blast name\b|\bsurname\b|\bfamily name\b|^last$/.test(n)) return p.lastName ?? null;
  if (/^(?:what is )?(?:your |full |legal |full legal |your legal |your full legal )?name$|^your name$/.test(n)) return full;

  // "Rank these roles: Associate Mobile Engineer..." and "Have you used GitHub Actions?" are not contact details.
  if (/\b(?:rank|experience|familiar|used|describe|built|roles)\b/.test(n) && !/\b(?:link|url|profile|number)\b/.test(n)) return undefined;
  if (/\be ?mail\b/.test(n)) return /\b(?:university|school|college|student|work|company)\b/.test(n) ? null : p.email ?? null;
  if (/\b(phone type|country code|phone extension)\b/.test(n)) return null;
  if (/\b(?:phone|telephone)\b|\b(?:mobile|cell)(?: (?:number|no|contact))?$|\b(?:mobile|cell) (?:number|no)\b/.test(n)) return p.phone ?? null;
  if (/\blinkedin\b/.test(n)) return p.linkedinUrl ?? null;
  if (/\bgithub\b/.test(n)) return p.githubUrl ?? null;
  if (/\b(website|portfolio|personal (site|url|page))\b/.test(n)) return p.portfolioUrl ?? null;

  // "Are you comfortable commuting to this location?" does not ask where the user lives.
  if (asksYesNo(f) && !isChoice(f)) return undefined;
  if (/\btime ?zone\b/.test(n)) return undefined;
  if (/\bcity\b/.test(n) && /\bcountry\b/.test(n) && !isChoice(f)) return [p.city, p.country].filter(Boolean).join(', ') || null;
  if (/\bcity\b/.test(n) && /\bstate\b/.test(n) && !isChoice(f)) return undefined; // the state is not on file
  if (/\bcity\b|\btown\b/.test(n)) return p.city ?? null;
  if (/\bcountry\b/.test(n)) return isChoice(f) ? countryOption(p.country, f.options!) : p.country ?? null;
  if (/\b(?:state of residence|home state|residential state|current state)\b|^(?:your )?(?:state|province)$/.test(n)) {
    const raw = p.extra && typeof p.extra === 'object' ? (p.extra as Record<string, unknown>).state : undefined;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }
  if (/\b(state|province|zip|postal|street|address)\b/.test(n)) return null;
  if (LIVES_WHERE.test(n) && isChoice(f)) return matchOption(p.city ?? '', f.options!) ?? countryOption(p.country, f.options!);
  if (LIVES_WHERE.test(n) || /\blocation\b|^where (?:do|will|would) you .*\bwork\w* from\b|\bwhere are you (based|located)\b|\bcurrent location\b/.test(n)) {
    const parts = [p.city, p.country].filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  return undefined;
}

const PAY_PLACE = /\bjob in .+ (?:amount in [a-z]{3}|say the currency)$/;
const PLAIN_AMOUNT = /^(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:inr|lpa|lakhs?)?$/i;

const FOREIGN_CURRENCY_RE = /\b(?:usd|eur|euros?|gbp|sgd|aed|cad|aud|chf|jpy|pln|brl|sek|sar)\b|\$|€|£|¥/i;

/** Convert a saved INR or LPA pay number when the target question explicitly asks for the opposite unit. */
function convertPayUnit(entryQuestion: string, answer: string, target: ResolverField, profileCurrency?: string | null): string | null {
  const targetText = `${target.label} ${(isChoice(target) ? target.options! : []).join(' ')}`;
  const srcText = `${entryQuestion} ${answer}`;
  if (FOREIGN_CURRENCY_RE.test(targetText) || FOREIGN_CURRENCY_RE.test(srcText)) return null;
  const targetLpa = /\b(?:lpa|lakhs?)\b/i.test(targetText);
  const srcLpa = /\b(?:lpa|lakhs?)\b/i.test(srcText);
  const targetInr = /\b(?:inr|rupees?)\b|₹/i.test(targetText);
  const srcInr = /\b(?:inr|rupees?)\b|₹/i.test(srcText) || profileCurrency?.toUpperCase() === 'INR';
  if (targetLpa === srcLpa) return null;
  const m = PLAIN_AMOUNT.exec(answer.trim());
  if (!m) return null;
  const raw = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  // INR raw -> LPA (require explicit INR signal on the source or INR profile currency so USD/unmarked salaries never convert to LPA).
  if (targetLpa && !srcLpa && srcInr && raw >= 100_000) {
    const lpa = Math.round((raw / 100_000) * 100) / 100;
    return target.fieldType === 'number' ? String(lpa) : `${lpa} LPA`;
  }
  // LPA -> INR raw (only unambiguous < 500 lakh figures when target is INR).
  if (!targetLpa && srcLpa && (targetInr || profileCurrency?.toUpperCase() === 'INR') && raw < 500) {
    return String(Math.round(raw * 100_000));
  }
  return null;
}

const CONDITIONAL_SERVING_NOTICE = /^if (?:you (?:are|re) )?(?:currently |presently )?(?:serving|on)(?: (?:your|a))? notice(?: period)?\b/;

function fromQA(n: string, f: ResolverField, qa: ResolverQAEntry[], company: string, profileCurrency?: string | null): ResolvedAnswer | null {
  const exact = qa.find((e) => questionIdentity(e.question, null) === n && e.answer?.trim());
  if (!exact && CONDITIONAL_SERVING_NOTICE.test(n)) {
    const serving = qa.find((e) => questionIdentity(e.question, null) === 'serving notice period');
    if (serving && NO_RE.test(serving.answer.trim())) {
      if (f.fieldType === 'text' || f.fieldType === 'textarea') return { answer: 'Not applicable', source: 'derived', confidence: 0.9, basis: 'You are not currently serving your notice period' };
      if (isChoice(f)) {
        const na = conform('Not applicable', f) ?? conform('N/A', f);
        if (na) return { answer: na, source: 'derived', confidence: 0.9, basis: 'You are not currently serving your notice period' };
      }
    }
  }
  const nContent = contentTokens(n);
  const isPay = /\b(?:salary|compensation|pay|ctc)\b/.test(n);
  const scored = qa
    .map((e) => {
      const nq = questionIdentity(e.question, null);
      // An answer about one company must not go to another: the closest match has to name this one too.
      if (nq !== n && (PAY_PLACE.test(nq) || PAY_PLACE.test(n))) return { e, score: 0, converted: null as string | null }; // pay in one country says nothing about another
      const otherCompany = !!company && ` ${n} `.includes(` ${company} `) && !` ${nq} `.includes(` ${company} `);
      if (nq === n) return { e, score: 1, converted: null as string | null };
      if (otherCompany && (!isChoice(f) || asksWorkedThere(n))) return { e, score: 0, converted: null as string | null };
      const another = asksAnother(nq, n);
      let score = another ? 0 : jaccard(nq, n);
      let converted: string | null = null;
      const wq = whyCanon(nq);
      const wn = whyCanon(n);
      if (wq && wn && wq === wn) {
        score = 0.95;
      } else if (!another && sameQualifiers(nq, n)) {
        const qContent = contentTokens(nq);
        const shared = sharedCount(qContent, nContent);
        if (shared >= 2) {
          const cs = setJaccard(qContent, nContent);
          if (cs > score) score = cs;
        }
      } else if (isPay && /\b(?:salary|compensation|pay|ctc)\b/.test(nq)) {
        const qNoUnit = nq.replace(/\b(?:lpa|lakhs?|inr|rupees?|rs)\b/g, '').replace(/\s+/g, ' ').trim();
        const nNoUnit = n.replace(/\b(?:lpa|lakhs?|inr|rupees?|rs)\b/g, '').replace(/\s+/g, ' ').trim();
        if (sameQualifiers(qNoUnit, nNoUnit) && qNoUnit === nNoUnit) {
          converted = convertPayUnit(e.question, e.answer, f, profileCurrency);
          if (converted) score = 0.85;
        }
      }
      return { e, score, converted };
    })
    .filter((x) => x.score >= 0.78 && (x.converted || x.e.answer?.trim()))
    .sort((a, b) => b.score - a.score);
  for (const { e, score, converted } of scored) {
    const raw = converted ?? e.answer.trim();
    const answer = conform(raw, f);
    if ((f.fieldType === 'text' || f.fieldType === 'textarea') && saysTooLittle(f.label, raw)) continue;
    if (answer && !isBareForOpen(answer, f)) return { answer, source: 'qa', confidence: score === 1 ? 0.9 : Math.round(score * 85) / 100 };
  }
  return null;
}

/** "90,000" to a question that said "amount in GBP" goes on the form as "90,000 GBP". */
function inPlaceCurrency(own: ResolvedAnswer, f: ResolverField): ResolvedAnswer {
  const code = PAY_PLACE_RE.exec(f.label)?.[1];
  const free = f.fieldType === 'text' || f.fieldType === 'textarea';
  return code && free && own.answer && /\d/.test(own.answer) && !namesCurrency(own.answer) ? { ...own, answer: `${own.answer} ${code}` } : own;
}

const TAKES_NUMBER = /\b(?:example|e\.?g\.?)[:,]?\s*\d[\d,]*\s*\)?\s*\*?\s*$|\bin days\b|\bnumber of days\b|\bnumbers? only\b/i;
const NUMBER_WITH_UNIT = /^(?:[A-Z]{3}|₹|rs\.?|\$|€|£)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:[A-Z]{3}|days?|₹|€|£)?$/i;

/** "30 days" to "Notice period in days. Example: 45" goes on the form as "30": such fields refuse anything else. */
function asPlainNumber(r: ResolvedAnswer, f: ResolverField): ResolvedAnswer {
  if (!r.answer || (f.fieldType !== 'text' && f.fieldType !== 'textarea') || !TAKES_NUMBER.test(f.label)) return r;
  if (/\bin days\b/i.test(f.label) && /^immediate(?:ly)?$/i.test(r.answer.trim())) return { ...r, answer: '0' };
  const number = NUMBER_WITH_UNIT.exec(r.answer.trim())?.[1];
  return number ? { ...r, answer: number.replace(/,/g, '') } : r;
}

export function resolveAnswer(
  asked: ResolverField,
  profile: ResolverProfile,
  qaEntries: ResolverQAEntry[],
  ctx?: Omit<DerivedContext, 'profile'>,
): ResolvedAnswer {
  return asPlainNumber(findAnswer(asked, profile, qaEntries, ctx), asked);
}

function findAnswer(
  asked: ResolverField,
  profile: ResolverProfile,
  qaEntries: ResolverQAEntry[],
  ctx?: Omit<DerivedContext, 'profile'>,
): ResolvedAnswer {
  const field = withPayPlace(asked, ctx, profile.country);
  if (field.fieldType === 'file') return NONE;
  // Visa, legal, demographic, signature and terms questions are the user's alone; traps and human checks are left untouched.
  if (isUserOnly(field.label, field.key) || onlyPromises(field.options, field.label) || notAQuestion(field.label, field.key)) return NONE;
  const n = questionIdentity(field.label, field.key);
  if (!n) return NONE;

  // 1. Derived from evidence (work history, location, resume tech).
  const d = deriveAnswer(field, n, { ...ctx, profile });
  if (d?.answer && !isBareForOpen(d.answer, field)) return { answer: d.answer, source: 'derived', confidence: 0.85, basis: d.basis };
  if (d?.final) return NONE;

  // 2. Deterministic profile rules (skipped when a derived rule claimed the question but had no evidence).
  const box = field.fieldType === 'checkbox';
  if (!d?.block && (!box || isChoiceOrButtons(field))) {
    const v = fromProfile(n, field, profile, ctx);
    // Yes and No buttons take only that.
    if (typeof v === 'string' && (!box || /^(?:true|false)$/.test(v))) {
      const a = conform(v, field);
      if (a && !isBareForOpen(a, field)) return { answer: a, source: 'profile', confidence: 0.95 };
    }
  }
  // 3. The user's own earlier answers.
  const own = fromQA(n, field, qaEntries, normalizeQuestion(ctx?.companyName ?? ''), profile.salaryCurrency);
  if (own) return inPlaceCurrency(own, field);
  // 4. What the app knows about how it found the job.
  const known = fallbackAnswer(field, n, ctx ?? {});
  return known?.answer ? { answer: known.answer, source: 'derived', confidence: 0.85, basis: known.basis } : NONE;
}
