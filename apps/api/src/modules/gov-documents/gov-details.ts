import { isUserOnly } from '../../common/form-rules/user-only';

/**
 * Details government forms ask for again and again. Birth date, category and disability are kept apart, behind
 * their own opt-in (below). Gender, religion, nationality and identity numbers are never kept: the user types those.
 */
export const DETAIL_KEYS = [
  'fullName', 'fatherName', 'motherName', 'guardianName', 'email', 'mobile',
  'addressLine1', 'addressLine2', 'city', 'district', 'state', 'pincode',
  'class10Board', 'class10School', 'class10RollNo', 'class10Year', 'class10Percent',
  'class12Board', 'class12School', 'class12RollNo', 'class12Year', 'class12Percent',
  'degreeName', 'degreeUniversity', 'degreeYear', 'degreePercent',
] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];
export type Details = Partial<Record<DetailKey, string>>;

const plain = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const NEVER = /\bcaptcha\b|\bsecurity code\b|\botp\b|\bone time\b|\bpassword\b|\bpin code sent\b|\baadhaa?r\b|\bpan (?:no|number|card)\b|\bspouse\b|\boccupation\b|\bincome\b|\bscribe\b/;
const TEN = /\b(?:class|std|standard) (?:10|x)(?:th)?\b|\b10th\b|\bmatric\w*|\bsslc\b|\bsecondary school\b(?! leaving)|\bhigh school\b/;
const TWELVE = /\b(?:class|std|standard) (?:12|xii)(?:th)?\b|\b12th\b|\bintermediate\b|\bhigher secondary\b|\bsenior secondary\b|\bhsc\b/;
const DEGREE = /\bgraduation\b|\bdegree\b|\bbachelors?\b|\buniversity\b/;

const PART: [string, RegExp][] = [
  ['Board', /\bboard\b/],
  ['RollNo', /\broll (?:no|number)\b/],
  ['Year', /\byear\b/],
  ['Percent', /\bpercentage\b|\bmarks in\b|\bpercent\b/],
  ['School', /\b(?:school|college|institut\w+) name\b|\bname of (?:the )?(?:school|college|institut\w+)\b/],
];

const DIRECT: [DetailKey, RegExp][] = [
  ['fatherName', /\bfathers? (?:full )?name\b|\bname of (?:the )?father\b/],
  ['motherName', /\bmothers? (?:full )?name\b|\bname of (?:the )?mother\b/],
  ['guardianName', /\bguardians? (?:full )?name\b|\bname of (?:the )?guardian\b/],
  ['email', /\be ?mail\b/],
  ['mobile', /^(?:confirm |re enter |registered |your )?(?:mobile|phone|contact)(?: (?:no|number|phone|phone number))?$/],
  ['pincode', /^(?:postal |permanent |correspondence )?pin ?code$|^pin$|^postal code$/],
  ['district', /^(?:permanent |correspondence )?district$/],
  ['state', /^(?:permanent |correspondence )?state(?: (?:or )?(?:ut|union territory))?$/],
  ['city', /^(?:permanent |correspondence )?(?:city|town|city town|city village|village town city|post office)$/],
  ['addressLine2', /\baddress (?:line )?2\b/],
  ['addressLine1', /\baddress (?:line )?1\b|^(?:permanent |correspondence |postal |residential |present )?address$/],
  ['fullName', /^(?:candidates? |applicants? |your |confirm )?(?:full )?name(?: (?:of (?:the )?(?:candidate|applicant)|as (?:per|in|on) .*))?$/],
];

/** Which saved detail a form field asks for. Null when unsure: a wrong value on a government form can end an application. */
export function detailFor(label: string, key?: string | null): DetailKey | null {
  const text = plain(label);
  if (!text || NEVER.test(text) || isUserOnly(label, key)) return null;
  // Parents first: "Father's name as in the class 10 certificate" is about the father.
  const named = DIRECT.find(([, re]) => re.test(text))?.[0];
  if (named) return named;
  const stages = [TEN.test(text) && 'class10', TWELVE.test(text) && 'class12', DEGREE.test(text) && 'degree'].filter(Boolean) as string[];
  if (stages.length !== 1) return null;
  const part = PART.find(([, re]) => re.test(text))?.[0];
  if (stages[0] === 'degree') {
    if (part === 'Year' || part === 'Percent') return `degree${part}`;
    if (/\bname of (?:the )?university\b|\buniversity name\b|^university$/.test(text)) return 'degreeUniversity';
    return /\bname of (?:the )?degree\b|\bdegree name\b|^degree$/.test(text) ? 'degreeName' : null;
  }
  return part ? (`${stages[0]}${part}` as DetailKey) : null;
}

export const CATEGORIES = ['UR', 'EWS', 'OBC', 'SC', 'ST'] as const;

/** Saved only after the user opts in, and used only on official government forms. */
export interface Personal {
  /** YYYY-MM-DD */
  birthDate?: string;
  category?: (typeof CATEGORIES)[number];
  /** Holds a certificate of benchmark disability (40% or more). */
  benchmarkDisability?: boolean;
}

/** The answer to a birth date, category or disability field, only where the label asks exactly that. */
export function personalAnswer(label: string, saved: Personal): string | null {
  const text = plain(label);
  if (/^(?:your |candidates? |applicants? |confirm |re enter )?(?:date of birth|birth date|dob)(?: (?:dd mm yyyy|as (?:per|in|on) .*))?$/.test(text)) {
    return saved.birthDate ? saved.birthDate.split('-').reverse().join('/') : null;
  }
  if (/^(?:select |your |candidates? |select your )?(?:(?:social |caste )?category|community)$/.test(text)) return saved.category ?? null;
  if (/^(?:are you a? ?|whether (?:you are )?a? ?|do you have a? ?)?(?:pwbd|persons? with benchmark disabilit(?:y|ies)|benchmark disabilit(?:y|ies))(?: pwbd)?(?: 40 or more)?$/.test(text)) {
    return saved.benchmarkDisability === undefined ? null : saved.benchmarkDisability ? 'Yes' : 'No';
  }
  return null;
}
