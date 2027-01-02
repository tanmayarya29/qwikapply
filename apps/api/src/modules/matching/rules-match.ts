/**
 * Scores a job against a resume with plain rules, so matching works when no AI provider is set up.
 * Pure: no I/O, `now` is injected. The score is explainable (skills named by the posting, role in the title,
 * years asked for) and the reason says exactly what was and was not found.
 */
import { checkEligibility, isSeniorTitle } from '../../common/eligibility';
import { TECH_TERMS } from '../resumes/tech-terms';
import type { CandidateJob } from './matching.logic';

export interface RulesProfile {
  skills: ReadonlySet<string>;
  /** Roles the user wants, or the ones on the resume when none are set. */
  roles: string[];
  /** Years of work covered by the resume's dated jobs; null when no dates could be read. */
  years: number | null;
}

export interface RulesResult { score: number; reason: string }

/** Different spellings of one skill. Keys and values are lower case. */
const ALIASES: Record<string, string> = {
  'node.js': 'nodejs', node: 'nodejs', 'react.js': 'react', reactjs: 'react', 'vue.js': 'vue', vuejs: 'vue', 'next.js': 'nextjs',
  'express.js': 'express', angularjs: 'angular', postgres: 'postgresql', golang: 'go', k8s: 'kubernetes', 'spring boot': 'spring',
  springboot: 'spring', restful: 'rest', js: 'javascript', ts: 'typescript', 'c sharp': 'c#', '.net': 'dotnet', mongo: 'mongodb',
  'google cloud': 'gcp', 'amazon web services': 'aws', 'power bi': 'powerbi', websockets: 'websocket',
};
const EXTRA_TERMS = ['c++', 'c#', 'ruby on rails', 'react native', 'ci/cd'];

/** Dictionary words that are also ordinary English. They only count when written the way the technology is. */
const EXACT_CASE: Record<string, RegExp> = {
  rest: /\bREST(?:ful)?\b/, express: /\bExpress(?:\.js|JS)?\b(?! (?:your|interest|yourself))/, spring: /\bSpring(?: ?Boot)?\b(?! (?:20\d\d|break|semester|intern))/,
  swift: /\bSwift(?:UI)?\b/, chef: /\bChef\b/, excel: /\b(?:MS |Microsoft )Excel\b|,\s*Excel\b/, soap: /\bSOAP\b/, sass: /\bSass\b|\bSASS\b/, dart: /\bDart\b/,
  vault: /\b(?:HashiCorp )Vault\b/, consul: /\bConsul\b/, envoy: /\bEnvoy\b/, oracle: /\bOracle (?:DB|Database|SQL|PL)/, sap: /\bSAP\b/, stripe: /\bStripe (?:API|SDK|integration)/,
  shopify: /\bShopify\b/, apache: /\bApache (?:HTTP|web)/, lambda: /\bLambda\b/, puppet: /\bPuppet\b/, salesforce: /\bSalesforce (?:Apex|development|admin)/, looker: /\bLooker\b/,
  flask: /\bFlask\b/, spark: /\bSpark\b/, sentry: /\bSentry\b/, scala: /\bScala\b/, rust: /\bRust\b/, ruby: /\bRuby\b/, github: /$^/, gitlab: /\bGitLab CI\b/, sso: /\bSSO\b/, ios: /\biOS\b/,
};
/** Ways of working, not skills a posting can be matched on. */
const IGNORED = new Set(['agile', 'scrum', 'kanban', 'jira', 'confluence', 'devops', 'saas', 'etl', 'sre', 'helm', 'git']);
const GO_RE = /\bGolang\b|\bGo\b(?=\s*(?:[,/);.]|and\b|or\b|programming|services?\b|developer|engineer|backend))|(?<=[,/(]\s?|\b(?:in|with|using|of|and|or) )Go\b(?!-| to\b)/;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VOCAB = [...new Set([...TECH_TERMS, ...Object.keys(ALIASES), ...EXTRA_TERMS])]
  .filter((t) => !IGNORED.has(t) && !EXACT_CASE[t] && !['go', 'node', 'golang'].includes(t))
  .sort((a, b) => b.length - a.length);
const VOCAB_RE = new RegExp(`(?<![a-z0-9.#+-])(?:${VOCAB.map(esc).join('|')})(?![a-z0-9#+])`, 'gi');

const LABELS: Record<string, string> = {
  nodejs: 'Node.js', nextjs: 'Next.js', postgresql: 'PostgreSQL', mysql: 'MySQL', mongodb: 'MongoDB', graphql: 'GraphQL', typescript: 'TypeScript', javascript: 'JavaScript',
  aws: 'AWS', gcp: 'GCP', dotnet: '.NET', 'ci/cd': 'CI/CD', rest: 'REST', grpc: 'gRPC', sql: 'SQL', nosql: 'NoSQL', html: 'HTML', css: 'CSS', php: 'PHP', ios: 'iOS', llm: 'LLM', nlp: 'NLP',
  fastapi: 'FastAPI', nestjs: 'NestJS', rabbitmq: 'RabbitMQ', dynamodb: 'DynamoDB', bigquery: 'BigQuery', pytorch: 'PyTorch', tensorflow: 'TensorFlow', powerbi: 'Power BI', jquery: 'jQuery',
  oauth: 'OAuth', jwt: 'JWT', saml: 'SAML', sso: 'SSO', soap: 'SOAP', sap: 'SAP', clickhouse: 'ClickHouse', elasticsearch: 'Elasticsearch', sqs: 'SQS', sns: 'SNS', s3: 'S3', ec2: 'EC2', cdn: 'CDN', dbt: 'dbt',
};
export const skillLabel = (t: string): string => LABELS[t] ?? t.charAt(0).toUpperCase() + t.slice(1);

/** Skills named in a text, in one spelling each. */
export function extractSkills(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(VOCAB_RE)) out.add(ALIASES[m[0].toLowerCase()] ?? m[0].toLowerCase());
  for (const [term, re] of Object.entries(EXACT_CASE)) if (re.test(text)) out.add(term);
  if (GO_RE.test(text)) out.add('go');
  return out;
}

const ROLE_WORDS: [RegExp, string][] = [
  [/\b(?:sde|swe)\b/g, 'software engineer'], [/\bback[- ]end\b/g, 'backend'], [/\bfront[- ]end\b/g, 'frontend'], [/\bfull[- ]?stack\b/g, 'fullstack'],
  [/\b(?:developer|programmer|engineering)\b/g, 'engineer'], [/\bml\b/g, 'machine learning'], [/\bsre\b/g, 'site reliability engineer'], [/\bdeployed\b/g, 'deploy'],
];
const LEVEL_WORDS = new Set(['senior', 'sr', 'junior', 'jr', 'lead', 'staff', 'principal', 'associate', 'intern', 'internship', 'i', 'ii', 'iii', 'iv', '1', '2', '3', 'and', 'of', 'the', 'a']);
const roleTokens = (s: string): Set<string> => {
  let t = s.toLowerCase();
  for (const [re, to] of ROLE_WORDS) t = t.replace(re, to);
  return new Set(t.split(/[^a-z0-9+#]+/).filter((w) => w && !LEVEL_WORDS.has(w)));
};

/**
 * Other names for the same work, added to what the title says: "Java Developer" and "Member of Technical Staff" are
 * software engineers, and so is a bare "Senior Engineer". AI reads the post afterwards, so a wrong guess costs a look, not an application.
 */
const ALSO: [RegExp, string][] = [
  [/\b(?:member of (?:the )?technical staff|s?mts|software development lead|technical lead|tech lead)\b/, 'software engineer'],
  [/(?<![a-z0-9])(?:java|python|golang|go|node(?:\.?js)?|react(?:\.?js)?|angular|vue|\.?net|c\+\+|c#|ruby|rails|rust|php|kotlin|scala|typescript|javascript|web|api|application|product|platform|mern|mean) (?:software )?(?:engineer|developer|programmer|sde)\b/, 'software engineer'],
  [/\b(?:react(?:\.?js)?|angular|vue|ui|javascript) (?:engineer|developer)\b/, 'frontend engineer'],
  [/(?<![a-z0-9])(?:java|golang|go|node(?:\.?js)?|\.?net|ruby|rails|php) (?:engineer|developer)\b/, 'backend engineer'],
  [/\b(?:machine learning|ml|gen ?ai|generative ai|llm|agentic)\b.*\b(?:engineer|developer)\b|\b(?:engineer|developer)\b.*\b(?:machine learning|ml|gen ?ai|generative ai|llm)\b/, 'ai engineer'],
];
const BARE_ENGINEER = /^(?:(?:senior|sr\.?|staff|lead|principal|associate|junior|jr\.?) +)*engineer(?: +(?:i{1,3}|iv|[1-4]))?$/;

const OTHER_TRADE = /\b(?:mechanical|electrical|electronics?|civil|structural|hardware|manufacturing|process|chemical|quality|sales|field|network|design|test|validation|construction|maintenance)\b/;

const titleTokens = (title: string): Set<string> => {
  const have = roleTokens(title);
  const t = title.toLowerCase().replace(/\s+/g, ' ');
  for (const [re, also] of ALSO) if (re.test(t)) for (const w of also.split(' ')) have.add(w);
  if (!OTHER_TRADE.test(t) && BARE_ENGINEER.test(t.split(/ [-–|] |[,(:|]/)[0].trim())) have.add('software');
  return have;
};

/** 0..1: how much of the best-fitting wanted role is in the job title. */
export function roleFit(title: string, roles: string[]): number {
  const have = titleTokens(title);
  let best = 0;
  for (const role of roles) {
    const want = [...roleTokens(role)];
    if (want.length) best = Math.max(best, want.filter((w) => have.has(w)).length / want.length);
  }
  return best;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A resume date as months since year 0; null when it cannot be read. A bare year counts from its January. */
function toMonths(s: unknown, now: Date): number | null {
  if (typeof s !== 'string' || !s.trim()) return null;
  const t = s.toLowerCase();
  if (/present|current|now|ongoing|date/.test(t)) return now.getUTCFullYear() * 12 + now.getUTCMonth();
  const year = /(?:19|20)\d{2}/.exec(t);
  if (!year) return null;
  const name = MONTHS.findIndex((m) => t.includes(m));
  const num = /^\s*(\d{1,2})[/-]/.exec(t);
  const month = name >= 0 ? name : num ? Math.min(11, Math.max(0, Number(num[1]) - 1)) : 0;
  return Number(year[0]) * 12 + month;
}

/** Years covered by dated jobs; overlapping jobs are counted once. */
export function yearsOfExperience(content: any, now: Date): number | null {
  const spans: [number, number][] = [];
  for (const e of Array.isArray(content?.experience) ? content.experience : []) {
    const a = toMonths(e?.startDate ?? e?.start, now);
    const b = toMonths(e?.endDate ?? e?.end, now);
    if (a !== null && b !== null && b >= a) spans.push([a, b]);
  }
  if (!spans.length) return null;
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of spans) {
    total += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  return Math.round((total / 12) * 10) / 10;
}

export function buildRulesProfile(content: any, rawText: string | null | undefined, wantedRoles: string[], now: Date): RulesProfile {
  const c = content && typeof content === 'object' ? content : {};
  const { _rawText, ...fields } = c;
  const text = [JSON.stringify(fields), rawText ?? _rawText ?? ''].join('\n');
  // The user listed these as skills, so no "is it an ordinary word" check is needed: "Go" in a skills list is Go.
  const listed = (Array.isArray(c.skills) ? c.skills : []).map((s: any) => String(typeof s === 'string' ? s : s?.name ?? '').toLowerCase().trim())
    .map((s: string) => ALIASES[s] ?? s).filter((s: string) => TECH_TERMS.has(s) || EXTRA_TERMS.includes(s) || ['go', 'nodejs', 'dotnet', 'c#', 'kubernetes'].includes(s));
  const own = (Array.isArray(c.experience) ? c.experience : []).map((e: any) => e?.role ?? e?.title).filter((r: unknown): r is string => typeof r === 'string' && !!r.trim());
  return { skills: new Set([...extractSkills(text), ...listed]), roles: wantedRoles.length ? wantedRoles : own, years: yearsOfExperience(c, now) };
}

const list = (terms: string[], max: number) => terms.slice(0, max).map(skillLabel).join(', ');

/** Titles that usually expect about eight years or more, even when the posting does not say so. */
const LEADERSHIP_TITLE = /\b(?:staff|principal|distinguished|architect|director|head|vp|manager)\b/i;
/** Leading people rather than writing software ("Engineering Manager", "Director of Engineering"). */
const PEOPLE_MANAGER_TITLE = /\b(?:manager|director|head of|vp|vice president)\b/i;

/** Null when the posting gives nothing to compare: no known skill named and no role in common. */
export function scoreByRules(job: Pick<CandidateJob, 'title' | 'description'>, profile: RulesProfile): RulesResult | null {
  const asked = [...extractSkills(`${job.title}\n${job.description}`)];
  const role = roleFit(job.title, profile.roles);
  if (!asked.length && role === 0) return null;

  const have = asked.filter((s) => profile.skills.has(s));
  const missing = asked.filter((s) => !profile.skills.has(s));
  // Postings list more tools than they need, so 8 named skills is a full set; fewer than 3 cannot earn full marks.
  const skill = Math.min(1, have.length / Math.min(8, Math.max(3, asked.length)));
  let score = 60 * skill + 35 * role;

  const notes: string[] = [];
  const years = profile.years;
  if (years !== null) {
    const min = checkEligibility(job, { maxYearsRequired: 99 }).minYears;
    if (min !== undefined && min > years) {
      score -= Math.min(35, 8 * (min - years) + 5);
      notes.push(`Asks for ${min}+ years; your resume shows about ${Math.floor(years)}.`);
    } else if (LEADERSHIP_TITLE.test(job.title) && years < 8) {
      score -= years < 5 ? 30 : 18;
      notes.push('The title is more senior than your resume.');
    } else if (min === undefined && isSeniorTitle(job.title) && years < 5) {
      score -= 12;
      notes.push('The title is more senior than your resume.');
    }
    if (/\bintern(?:ship)?\b/i.test(job.title) && years >= 2) {
      score -= 40;
      notes.push('This is an internship.');
    }
  }

  if (PEOPLE_MANAGER_TITLE.test(job.title) && !profile.roles.some((r) => PEOPLE_MANAGER_TITLE.test(r))) {
    score -= 25;
    notes.push('This is a management role, which you did not ask for.');
  }

  const facts = [
    asked.length ? (have.length ? `Matches ${have.length} of ${asked.length} skills it names: ${list(have, 5)}.` : 'None of the skills it names are on your resume.') : 'It names no skills we recognise.',
    missing.length && have.length ? `Not on your resume: ${list(missing, 3)}.` : '',
    ...notes,
  ];
  return { score: Math.max(0, Math.min(95, Math.round(score))), reason: facts.filter(Boolean).join(' ') };
}
