/**
 * Pure job-eligibility checks shared by the API and the browser extension: does a posting ask for more years of
 * experience than the user allows, or for a graduation year/batch the user is not in? No imports, no I/O.
 * Fail-open everywhere: when nothing can be parsed (or anything throws) the job is eligible.
 */

export interface EligibilityJob {
  title?: string | null;
  description?: string | null;
}

export interface EligibilityLimits {
  /** Skip jobs whose text asks for MORE years than this. null/undefined = no limit. */
  maxYearsRequired?: number | null;
  /** Skip jobs that state graduation years none of which is in this list. Empty/undefined = no limit. */
  graduationYears?: number[] | null;
}

export interface EligibilityResult {
  eligible: boolean;
  /** Plain-English reason, e.g. "asks for 3+ years of experience (you set a limit of 1)". */
  reason?: string;
  /** The lowest stated minimum years of experience found in the text. */
  minYears?: number;
  /** Graduation years/batches the text restricts the role to. */
  gradYears?: number[];
}

const WORDS: Record<string, number> = {
  zero: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15,
};
const NUM = String.raw`(\d{1,2}(?:\.\d)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen)`;
const toNum = (s: string): number => {
  const w = WORDS[s.toLowerCase()];
  return w !== undefined ? w : Math.floor(parseFloat(s));
};

/** "3-5 years", "0 to 2 yrs", "1+ years", "minimum 3 years", "5 yrs", "two years". */
const YEARS_RE = new RegExp(
  String.raw`(?<pre>\b(?:minimum(?: of)?|min\.?|at ?least|up ?to|upto|less than|under|maximum(?: of)?|max\.?|over|more than)\s*)?` +
    String.raw`\b${NUM}(?:\s*\+)?(?:\s*(?:-|–|—|to)\s*${NUM}(?:\s*\+)?)?\s*(?:\+\s*)?(?<unit>years?|yrs?|months?)\b`,
  'gi',
);

/** Words that make a "N years" mention about the candidate's own work experience. */
const EXPERIENCE_CONTEXT =
  /\b(experience|experienced|exp|relevant|professional|hands[- ]on|proven|track record|background|working (?:in|with|as)|work(?:ed)? (?:in|with|as)|in (?:software|engineering|development|a similar|the field|the industry|a related|backend|frontend|full[- ]?stack|data|testing|qa|design|marketing|sales|finance|operations|support|devops|cloud|mobile))\b/i;
/** Text right after the number that makes it about the company/other things, not required experience. */
const AFTER_NEGATIVE = /^\s*(?:in business|of history|of age|old\b|of service|of excellence|of innovation|of operation|serving|of growth|and counting|strong|young)/i;
/** Text right before the number that makes it about the company. */
const BEFORE_NEGATIVE = /\b(?:we(?:'ve| have)|we are|our (?:company|team|firm|history)|company has|firm has|founded|established|since|for over|for more than|celebrat\w+|over the (?:last|past)|in the last|in the past)\W*(?:\w+\W+){0,3}$/i;

const FRESHER_RE = /\b(freshers?|fresh graduates?|new grads?(?:uates?)?|entry[- ]level|no (?:prior |previous |relevant )?(?:work |professional )?experience (?:is )?(?:required|needed|necessary)|without (?:any )?(?:prior )?experience|0 ?(?:-|to) ?\d (?:years?|yrs?))\b/i;

/** Lowest stated minimum years of experience, or undefined when the text states none. */
function parseMinYears(text: string): number | undefined {
  let min: number | undefined;
  const take = (n: number) => {
    if (Number.isFinite(n) && n >= 0 && n <= 50) min = min === undefined ? n : Math.min(min, n);
  };
  if (FRESHER_RE.test(text)) take(0);
  YEARS_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = YEARS_RE.exec(text))) {
    const start = m.index;
    const end = start + m[0].length;
    const before = text.slice(Math.max(0, start - 60), start);
    const after = text.slice(end, end + 80);
    const around = `${before.slice(-40)} ${m[0]} ${after}`;
    if (AFTER_NEGATIVE.test(after)) continue;
    if (BEFORE_NEGATIVE.test(before)) continue;
    if (!EXPERIENCE_CONTEXT.test(around)) continue;
    const unit = (m.groups?.unit ?? '').toLowerCase();
    const a = toNum(m[2]);
    const pre = (m.groups?.pre ?? '').toLowerCase();
    if (unit.startsWith('month')) {
      take(Math.floor(a / 12));
    } else if (/up ?to|upto|less than|under|max/.test(pre)) {
      take(0); // "up to 2 years" caps the experience: the role is open to people with none
    } else {
      take(a);
    }
  }
  return min;
}

const YEAR = String.raw`(?:19|20)\d{2}`;
const YEAR_LIST = String.raw`(${YEAR}(?:\s*(?:,|/|&|and|or|-|–|—|to)\s*${YEAR})*)`;
const GRAD_NOUN = String.raw`(?:graduates?|graduating|grads?|batch(?:es)?|passouts?|pass[- ]outs?|pass out|alumni|class)`;
const GRAD_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(?:class|batch) of\s*${YEAR_LIST}`, 'gi'),
  new RegExp(String.raw`\b${YEAR_LIST}\s*(?:\(\s*)?${GRAD_NOUN}\b`, 'gi'),
  new RegExp(String.raw`\bgraduat(?:ing|ed|e|es|ion)\s+(?:in|by|on|before|between|during|from)?\s*(?:(?:early|late|mid|spring|summer|fall|autumn|winter)\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+)?${YEAR_LIST}`, 'gi'),
  new RegExp(String.raw`\bpass(?:ing|ed)? out (?:in|by|of)?\s*${YEAR_LIST}`, 'gi'),
];

/** Expands "2024-2026" (range) and "2024/2025" (list) into individual years. */
function expandYears(list: string): number[] {
  const nums = list.match(new RegExp(YEAR, 'g'))?.map(Number) ?? [];
  const isRange = /(?:-|–|—|\bto\b)/.test(list.replace(new RegExp(YEAR, 'g'), ''));
  if (isRange && nums.length === 2 && nums[1] >= nums[0] && nums[1] - nums[0] <= 6) {
    return Array.from({ length: nums[1] - nums[0] + 1 }, (_, i) => nums[0] + i);
  }
  return nums;
}

function parseGradYears(text: string): number[] {
  const found = new Set<number>();
  for (const re of GRAD_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) for (const y of expandYears(m[1])) if (y >= 2000 && y <= 2100) found.add(y);
  }
  return [...found].sort((a, b) => a - b);
}

const SENIOR_TITLE = /(?:^|[^a-z])(?:senior|sr\.?|lead|staff|principal|manager|director|head of|architect|vp)(?![a-z])/i;

/** Seniority words in a title (only meaningful for a user who wants entry-level roles). */
export function isSeniorTitle(title: string | null | undefined): boolean {
  return !!title && SENIOR_TITLE.test(title);
}

/**
 * Is this posting open to the user? Years: the LOWEST minimum the text states must not exceed maxYearsRequired.
 * Graduation: when the text names graduation years, one of them must be in the user's list. Titles with a seniority
 * word are out when maxYearsRequired is 2 or less. Missing data, or any parse error, means eligible.
 */
export function checkEligibility(job: EligibilityJob, limits: EligibilityLimits): EligibilityResult {
  try {
    const title = (job.title ?? '').trim();
    const description = (job.description ?? '').replace(/\s+/g, ' ').trim();
    const max = typeof limits.maxYearsRequired === 'number' && limits.maxYearsRequired >= 0 ? limits.maxYearsRequired : null;
    const mine = (limits.graduationYears ?? []).filter((y) => Number.isFinite(y));

    if (max !== null && max <= 2 && isSeniorTitle(title)) return { eligible: false, reason: 'Senior role' };

    const text = `${title}. ${description}`;
    const minYears = max !== null ? parseMinYears(text) : undefined;
    const gradYears = mine.length ? parseGradYears(text) : [];
    const result: EligibilityResult = { eligible: true };
    if (minYears !== undefined) result.minYears = minYears;
    if (gradYears.length) result.gradYears = gradYears;

    if (max !== null && minYears !== undefined && minYears > max) {
      return { ...result, eligible: false, reason: `asks for ${minYears}+ years of experience (you set a limit of ${max})` };
    }
    if (mine.length && gradYears.length && !gradYears.some((y) => mine.includes(y))) {
      return {
        ...result,
        eligible: false,
        reason: `is for the ${gradYears.join('/')} graduating batch (you chose ${[...mine].sort((a, b) => a - b).join(', ')})`,
      };
    }
    return result;
  } catch {
    return { eligible: true };
  }
}
