/**
 * Answers derived from EVIDENCE rather than stored directly: work history, where the candidate lives,
 * and what is (not) on the resume. Pure, no I/O.
 *
 * Rule of thumb (same as the resolver): never invent. Anything without evidence returns no answer,
 * and the question goes to the user. For choice fields only an exact option label is ever returned.
 *
 * Rule order (first rule that recognises the question owns it):
 *   1. "ever employed by <posting company>" -> "never" option / "No" when the company is not in the work history
 *   2. "years of experience in <named technology>" -> "None" when no named technology appears on the resume
 *      (otherwise the question is blocked from the generic years-of-experience rule)
 *   3. "present in <city>, what best describes your situation" (current / relocate / remote-only options)
 *   4. "able to work from our <city> office" -> Yes with city / preferred-location / relocation evidence
 *   5. "currently based in <places>" Yes/No
 *   6. school, degree, field of study and their years; current employer and job title, as the resume has them
 */
import {
  YES_RE,
  countryCode,
  extraFlag,
  isChoice,
  isChoiceOrButtons,
  normalizeQuestion,
  yesNo,
} from './answer-resolver';
import type { ResolverField, ResolverProfile } from './answer-resolver';
import { NUMBER_WORDS } from '../../common/form-rules/number-words';
import { matchNumberOption, matchOption } from '../../common/form-rules/option-match';
import { declineTexts } from '../../common/form-rules/text-messages';
import { WORLDWIDE } from '../../common/remote-reach';
import { countriesIn } from '../matching/places';
import { degreeLevel, yearOf } from './resume-facts';
import type { ResumeFacts } from './resume-facts';

export interface DerivedContext {
  profile: ResolverProfile;
  /** The posting's company. */
  companyName?: string | null;
  /** Full text of the master resume (skills, experience, projects). */
  resumeText?: string | null;
  /** experience[].company from the master resume. */
  resumeCompanies?: string[];
  /** The skills list of the master resume. */
  resumeSkills?: string[];
  /** JobPreference.locations, parsed. */
  preferredLocations?: string[];
  /** Education and latest job from the master resume. */
  facts?: ResumeFacts;
  /** The job came from the company's own job board, which is what "How did you hear about us?" asks. */
  fromCareersPage?: boolean;
  jobLocation?: string | null;
  jobCountries?: string[];
}

export interface DerivedAnswer {
  answer: string | null;
  basis?: string;
  /** The question was recognised but has no evidence: do not fall through to generic profile rules. */
  block?: boolean;
  /** Only this job's own facts answer it: not the profile, nor what was said on another form. */
  final?: boolean;
}

// ------------------------------------------------------------------ places

export const CITY_ALIASES: string[][] = [
  ['bangalore', 'bengaluru', 'bengalooru'],
  ['gurgaon', 'gurugram'],
  ['mumbai', 'bombay'],
  ['chennai', 'madras'],
  ['kolkata', 'calcutta'],
  ['delhi', 'new delhi'],
  ['pune', 'poona'],
  ['kochi', 'cochin'],
  ['thiruvananthapuram', 'trivandrum'],
  ['mysuru', 'mysore'],
  ['visakhapatnam', 'vizag'],
  ['new york', 'new york city', 'nyc'],
  ['san francisco', 'sf'],
  ['hyderabad'], ['noida'], ['ahmedabad'], ['jaipur'], ['kochi'], ['london'], ['warsaw'], ['berlin'],
  ['singapore'], ['toronto'], ['dublin'], ['amsterdam'], ['paris'], ['seattle'], ['austin'], ['boston'],
];

const NON_PLACES = new Set(['remote', 'hybrid', 'anywhere', 'onsite', 'on site', 'flexible']);

const normPlace = (s: string) => normalizeQuestion(s).replace(/^(the|a|an) /, '');

function canonCity(name: string): string {
  const n = normPlace(name);
  for (const group of CITY_ALIASES) if (group.includes(n)) return group[0];
  return n;
}

function isKnownCity(name: string, extra: Set<string>): boolean {
  const n = normPlace(name);
  return CITY_ALIASES.some((g) => g.includes(n)) || extra.has(canonCity(n));
}

/** 2-letter US state abbreviations that collide with ISO country codes (e.g. "San Francisco, CA" != Canada). */
const STATE_ABBRS = new Set(['ca', 'de', 'in', 'id', 'la', 'ma', 'md', 'me', 'mo', 'ms', 'mt', 'nc', 'pa', 'ga', 'va', 'tn', 'co', 'al', 'ar', 'az', 'il', 'fl', 'ny', 'tx', 'wa', 'or', 'oh', 'mi', 'mn', 'nj', 'ct', 'ut', 'nv', 'sc', 'ky', 'wi']);
const isCountryName = (s: string, hasCityPrefix = false) => {
  const n = normPlace(s);
  if (hasCityPrefix && /^[a-z]{2}$/.test(n) && STATE_ABBRS.has(n)) return false;
  return countryCode(n) !== null;
};

/** City names this candidate/context knows about, canonicalised (cities only, never countries). */
function knownCities(ctx: DerivedContext): Set<string> {
  const set = new Set<string>();
  for (const g of CITY_ALIASES) for (const a of g) set.add(canonCity(a));
  for (const l of ctx.preferredLocations ?? []) {
    const n = normPlace(l);
    if (n && !NON_PLACES.has(n) && !isCountryName(l)) set.add(canonCity(n));
  }
  if (ctx.profile.city) set.add(canonCity(ctx.profile.city));
  return set;
}

/** Surface names (all aliases + preferred + profile city) to scan for inside a sentence. */
function placeNames(ctx: DerivedContext): { name: string; canon: string }[] {
  const out: { name: string; canon: string }[] = [];
  for (const g of CITY_ALIASES) for (const a of g) out.push({ name: a, canon: g[0] });
  const extras = [...(ctx.preferredLocations ?? []), ctx.profile.city ?? ''];
  for (const l of extras) {
    const n = normPlace(l);
    if (n && !NON_PLACES.has(n) && !isCountryName(l)) out.push({ name: n, canon: canonCity(n) });
  }
  return out.sort((a, b) => b.name.length - a.name.length);
}

/** Distinct canonical cities mentioned in the text. */
function citiesIn(text: string, ctx: DerivedContext): string[] {
  let n = ` ${normalizeQuestion(text)} `;
  const found: string[] = [];
  for (const { name, canon } of placeNames(ctx)) {
    const marker = ` ${name} `;
    if (n.includes(marker)) {
      if (!found.includes(canon)) found.push(canon);
      n = n.split(marker).join(' ');
    }
  }
  return found;
}

const livesIn = (city: string, ctx: DerivedContext) =>
  !!ctx.profile.city && canonCity(ctx.profile.city) === city;
const prefers = (city: string, ctx: DerivedContext) =>
  (ctx.preferredLocations ?? []).some((l) => canonCity(l) === city);

// ------------------------------------------------------------------ 1. employment history

const LEGAL_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|gmbh|pvt|plc|ag|sa|bv)\b/g;
const normCompany = (s: string) => normalizeQuestion(s).replace(LEGAL_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
const hasWord = (haystack: string, needle: string) => !!needle && ` ${haystack} `.includes(` ${needle} `);

/** Employers better known for what engineers build with. Their name in a project line is the product. */
const PRODUCTS = new Set(('mongodb redis elastic docker gitlab github databricks snowflake confluent datadog grafana grafana labs hashicorp postman stripe twilio cloudflare '
  + 'figma openai anthropic temporal supabase vercel sentry kong atlassian slack notion langchain pinecone newrelic neo4j airbyte cohere razorpay segment okta auth0 launchdarkly netlify').split(' '));

/**
 * 'maybe' when the name is on the resume but not as an employer: only the user knows what "Meta" in a project line means.
 * MongoDB as a skill, or in a project line, is a database and not a job at MongoDB.
 */
function inWorkHistory(company: string, ctx: DerivedContext): 'yes' | 'maybe' | 'no' {
  const c = normCompany(company);
  const employers = (ctx.resumeCompanies ?? []).map(normCompany).filter(Boolean);
  if (employers.includes(c)) return 'yes';
  if (employers.some((e) => hasWord(e, c) || hasWord(c, e))) return 'maybe';
  const text = normalizeQuestion(ctx.resumeText ?? '');
  if (!hasWord(text, c)) return 'no';
  const aSkill = PRODUCTS.has(c) || (ctx.resumeSkills ?? []).some((s) => normCompany(s) === c);
  return aSkill && !new RegExp(`\\b(?:at|joined|employed by|intern with|contractor for|consultant for|client|clients) ${c}\\b`).test(text) ? 'no' : 'maybe';
}

/** Asks whether the user has worked there, or does now. Wanting to, or being open to it, is another question. */
const WORKED_THERE = new RegExp([
  '\\byou (?:\\w+ ){0,8}(?:employed|worked|interned|consulted|contracted)\\b',
  '\\b(?:are|were) you (?:\\w+ ){0,7}(?:employee|contractor|intern)\\b',
  '\\b(?:do|did) you (?:\\w+ ){0,3}work (?:for|at)\\b',
  '\\b(?:previous|prior|past|former) employment\\b',
].join('|'));
const NOT_ABOUT_HISTORY = /\b(?:want|like|love|hope|willing|open to|interested|excite\w*|comfortable|able to|agree|relatives?|relationships?|related|family|familial|spouse|partner|friends?|anyone|someone|know|conflicts?|outside|investments?|government|public official|referr\w*)\b/;

/** "Have you ever worked here?": only the work history or the user may answer it. */
export const asksWorkedThere = (n: string) => WORKED_THERE.test(n) && !NOT_ABOUT_HISTORY.test(n.replace(/\blet us know\b/g, ' '));

const NAME = "[A-Z][\\w&.'’-]*";
const NAMES_AFTER = new RegExp(`\\b(?:at|for|by|with|within(?: the)?|from)\\s+(?:the )?(${NAME}(?:\\s+(?:of |and |& )?${NAME})*)`, 'g');
/** "Have you worked for the Government / a VC-backed startup?" names no employer. */
const NOT_A_COMPANY = /\b(?:government|military|army|federal|state|ministry|police|public|vc|pe|startup|scale ?up|agency|bank|contractor|dealer|partner|us|uk|eu|india)\b/i;

/** Other companies a question names: "worked at Capital One or a company it acquired (for example Discover, ING Direct)". */
function otherCompanies(label: string): string[] {
  const names = [...label.matchAll(NAMES_AFTER)].map((m) => m[1]);
  if (!names.length) return [];
  for (const list of label.matchAll(/\(([^)]+)\)|\b(?:such as|including but not limited to|including)\s+(.+)$/g)) {
    for (const part of (list[1] ?? list[2]).replace(/^(?:for example|e\.?g\.?,?|i\.?e\.?,?)\s*/i, '').split(/,|\bor\b|\band\b/)) {
      const name = new RegExp(`^\\s*(${NAME}(?:\\s+${NAME})*)`).exec(part)?.[1];
      if (name) names.push(name);
    }
  }
  return [...new Set(names.map((x) => x.replace(/[.,'’]+$/, '').trim()))].filter((x) => normCompany(x).length > 1);
}

/** Somebody else's company: only the work history can say, and only a clear no is ours to give. */
function employmentElsewhere(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (/^if\b/.test(n) || !asksWorkedThere(n) || (!isChoice(f) && f.fieldType !== 'checkbox' && !/^(?:do|did|have|are|were) you\b/.test(n))) return undefined;
  const names = otherCompanies(f.label);
  if (!names.length || names.some((x) => NOT_A_COMPANY.test(x))) return undefined;
  if (!(ctx.resumeCompanies ?? []).length || names.some((x) => inWorkHistory(x, ctx) !== 'no')) return { answer: null, final: true };
  const no = yesNo(false, f);
  return no ? { answer: no, basis: `${names[0]} not in your work history` } : { answer: null, final: true };
}

function employment(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const company = ctx.companyName ? normCompany(ctx.companyName) : '';
  if (!company || !hasWord(n, company)) return employmentElsewhere(f, n, ctx);
  if (/^if\b/.test(n) || !asksWorkedThere(n)) return undefined;
  if (!(ctx.resumeCompanies ?? []).length) return { answer: null }; // no work history on file: no evidence either way

  const display = ctx.companyName!.trim();
  const worked = inWorkHistory(display, ctx);
  if (worked === 'maybe') return { answer: null };
  if (worked === 'no') {
    const basis = `${display} not in your work history`;
    const never = isChoice(f)
      ? f.options!.filter((o) => /\bnever\b|\bhave not (?:previously )?been\b/i.test(o) && /\b(employ\w*|work\w*|contract\w*|consult\w*)\b/i.test(o))
      : [];
    if (never.length === 1) return { answer: never[0], basis };
    if (isChoice(f) && never.length > 1) return { answer: null };
    if (/\bnever\b/.test(n)) return { answer: null };
    const no = yesNo(false, f);
    return no ? { answer: no, basis } : { answer: null };
  }
  // The company IS in the work history. Only an unambiguous "have you ever/previously worked" Yes/No is answered.
  if (isChoice(f) && f.options!.every((o) => YES_RE.test(o.trim()) || /^no\b/i.test(o.trim()) || /^n\/?a$/i.test(o.trim()))) {
    if (/\b(ever|previously|formerly|before|past)\b/.test(n) && !/\b(currently|current|presently)\b/.test(n)) {
      const yes = yesNo(true, f);
      if (yes) return { answer: yes, basis: `${display} is in your work history` };
    }
  }
  return { answer: null };
}

// ------------------------------------------------------------------ 2. technology experience

const TECHS: { names: string[]; label: RegExp }[] = [
  { names: ['go', 'golang'], label: /\bGo\b|\bGolang\b/ },
  { names: ['ruby', 'ruby on rails', 'rails'], label: /\bRuby\b|\bRails\b/i },
  { names: ['rust'], label: /\bRust\b/i },
  { names: ['java'], label: /\bJava\b/i },
  { names: ['kotlin'], label: /\bKotlin\b/i },
  { names: ['scala'], label: /\bScala\b/i },
  { names: ['swift'], label: /\bSwift\b/ },
  { names: ['elixir'], label: /\bElixir\b/i },
  { names: ['erlang'], label: /\bErlang\b/i },
  { names: ['haskell'], label: /\bHaskell\b/i },
  { names: ['clojure'], label: /\bClojure\b/i },
  { names: ['perl'], label: /\bPerl\b/i },
  { names: ['c++', 'cpp'], label: /C\+\+/ },
  { names: ['c#', 'csharp', '.net', 'dotnet'], label: /C#|\.NET\b/i },
  { names: ['php'], label: /\bPHP\b/i },
  { names: ['python'], label: /\bPython\b/i },
  { names: ['typescript'], label: /\bTypeScript\b/i },
  { names: ['javascript', 'node.js', 'nodejs'], label: /\bJavaScript\b/i },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Word-boundary match that treats letters/digits/+/# as part of a word ("Go" != "good", "Java" != "JavaScript"). */
function mentionsTech(text: string, names: string[]): boolean {
  return names.some((nm) => new RegExp(`(?<![A-Za-z0-9+#])${escapeRe(nm)}(?![A-Za-z0-9+#])`, 'i').test(text));
}

const NONE_OPTION = /^(none|no experience|no professional experience|0|0 years?|zero( years?)?|never)$/i;

/** "Years of software development experience in Python/Java/Go": any one of them counts, so that is the whole career. */
function yearsInAnyOf(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const total = ctx.profile.yearsExperience;
  if (total === null || total === undefined || !/\bhow many years\b/.test(n) || !/\b(?:software|backend|programming|coding)\b/.test(n) || !/[\w#+.]+\s*\/\s*[\w#+.]+\s*\/\s*[\w#+.]+/.test(f.label)) return undefined;
  const named = TECHS.filter((t) => t.label.test(f.label));
  if (named.length < 2 || !named.some((t) => mentionsTech(ctx.resumeText ?? '', t.names))) return undefined;
  const answer = isChoice(f) ? matchNumberOption(total, f.options!) : f.fieldType === 'number' || f.fieldType === 'text' ? String(total) : null;
  return answer ? { answer, basis: 'Your years of experience' } : undefined;
}

const BUDGET = /\b(?:max(?:imum)?|budget|offered|offering)\b[^?]*?(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?)\b/i;

/** "The max budget is 9 LPA, are you comfortable with it?", measured against the pay the user said they expect. */
function budgetFits(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const lakhs = Number(BUDGET.exec(f.label)?.[1]);
  const { salaryExpectation: hoped, salaryCurrency, salaryPeriod } = ctx.profile;
  if (!lakhs || !hoped || salaryCurrency !== 'INR' || (salaryPeriod || 'year') !== 'year' || !/\b(?:comfortable|okay|ok|fine|acceptable|interested|agree)\b/.test(n)) return undefined;
  const answer = yesNo(lakhs * 100_000 >= Number(hoped), f);
  return answer ? { answer, basis: 'Compared with the salary you expect' } : undefined;
}

function techExperience(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!/\byears?\b/.test(n) || !/\bexperience\b/.test(n)) return undefined;
  if (extraFlag(ctx.profile, 'useTotalExperienceForSkills') === true && ctx.profile.yearsExperience !== null && ctx.profile.yearsExperience !== undefined) {
    return undefined;
  }
  const named = TECHS.filter((t) => t.label.test(f.label));
  if (!named.length) return undefined;
  const resume = ctx.resumeText ?? '';
  if (!resume.trim()) return { answer: null, block: true };
  if (named.some((t) => mentionsTech(resume, t.names))) return { answer: null, block: true };
  const list = named.map((t) => t.names[0]).join(', ');
  const basis = `${list} not found on your resume`;
  if (isChoice(f)) {
    const none = f.options!.filter((o) => NONE_OPTION.test(o.trim()));
    return none.length === 1 ? { answer: none[0], basis } : { answer: null, block: true };
  }
  if (f.fieldType === 'number') return { answer: '0', basis };
  return { answer: null, block: true };
}

const EXTRA_SKILLS_FOR_CHECK: { names: string[]; label: RegExp }[] = [
  ...TECHS,
  { names: ['aws', 'amazon web services'], label: /\bAWS\b|amazon web services/i },
  { names: ['gcp', 'google cloud', 'google cloud platform'], label: /\bGCP\b|google cloud/i },
  { names: ['azure', 'microsoft azure'], label: /\bAzure\b/i },
  { names: ['docker'], label: /\bDocker\b/i },
  { names: ['kubernetes', 'k8s'], label: /\bKubernetes\b|\bk8s\b/i },
  { names: ['kafka', 'apache kafka'], label: /\bKafka\b/i },
  { names: ['redis'], label: /\bRedis\b/i },
  { names: ['postgresql', 'postgres'], label: /\bPostgres(?:QL)?\b/i },
  { names: ['mysql'], label: /\bMySQL\b/i },
  { names: ['mongodb', 'mongo'], label: /\bMongo(?:DB)?\b/i },
  { names: ['graphql'], label: /\bGraphQL\b/i },
  { names: ['react', 'react.js', 'reactjs'], label: /\bReact(?:\.?js)?\b/i },
  { names: ['angular'], label: /\bAngular\b/i },
  { names: ['vue', 'vue.js', 'vuejs'], label: /\bVue(?:\.?js)?\b/i },
  { names: ['next.js', 'nextjs'], label: /\bNext\.?js\b/i },
  { names: ['fastapi'], label: /\bFastAPI\b/i },
  { names: ['django'], label: /\bDjango\b/i },
  { names: ['flask'], label: /\bFlask\b/i },
  { names: ['spring boot', 'spring'], label: /\bSpring(?: Boot)?\b/i },
  { names: ['terraform'], label: /\bTerraform\b/i },
  { names: ['jenkins'], label: /\bJenkins\b/i },
  { names: ['ci/cd', 'cicd'], label: /\bCI\s*\/?\s*CD\b/i },
  { names: ['linux', 'rhel'], label: /\bLinux\b|\bRHEL\b/i },
  { names: ['llm', 'llms', 'large language model', 'large language models'], label: /\bLLMs?\b|large language models?/i },
  { names: ['rag', 'retrieval augmented generation'], label: /\bRAG\b|retrieval[- ]augmented/i },
  { names: ['langchain'], label: /\bLangChain\b/i },
  { names: ['pytorch'], label: /\bPyTorch\b/i },
  { names: ['tensorflow'], label: /\bTensorFlow\b/i },
  { names: ['spark', 'apache spark'], label: /\bSpark\b/i },
  { names: ['airflow'], label: /\bAirflow\b/i },
  { names: ['snowflake'], label: /\bSnowflake\b/i },
  { names: ['databricks'], label: /\bDatabricks\b/i },
  { names: ['elasticsearch'], label: /\bElasticsearch\b/i },
  { names: ['playwright'], label: /\bPlaywright\b/i },
  { names: ['selenium'], label: /\bSelenium\b/i },
  { names: ['cypress'], label: /\bCypress\b/i },
  { names: ['grafana'], label: /\bGrafana\b/i },
  { names: ['datadog'], label: /\bDatadog\b/i },
];

const HAS_EXP_YN_RE = /^(?:do|have) you (?:have )?(?:any )?(?:hands[- ]on |prior |previous |direct |practical |proven |strong |relevant |professional |production |real[- ]world )*(?:experience|proficiency|familiarity)\b|\b(?:experience|familiarity) (?:working |developing |building |deploying |using )?(?:with|in|on|using)\b/;
const NOT_YN_EXP_RE = /\byears?\b|\byrs?\b|\bmonths?\b|\bminimum\b|\bat least\b|\bhow many\b|\bif (?:so|yes)\b|\bpeople management\b|\bmanaging a team\b|\bleading a team\b|\bdirect reports?\b|\bdescribe\b|\bexplain\b|\bplease (?:specify|list|share)\b/;

/**
 * "Do you have experience working with cloud platforms such as AWS, GCP, or Azure?" (Yes/No):
 * answers "Yes" only when grounded in the user's resume text / skills list. Never invents "No"
 * (candidates may know tools omitted from a short resume) or "Yes" for unlisted technologies.
 */
function hasTechExperience(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!isChoiceOrButtons(f) || !HAS_EXP_YN_RE.test(n) || NOT_YN_EXP_RE.test(n)) return undefined;
  if (!yesNo(true, f) || !yesNo(false, f)) return undefined;
  const resume = ctx.resumeText ?? '';
  const skills = (ctx.resumeSkills ?? []).map((s) => s.trim()).filter(Boolean);
  if (!resume.trim() && !skills.length) return undefined;
  const haystack = `${resume}\n${skills.join(', ')}`;

  const named = EXTRA_SKILLS_FOR_CHECK.filter((t) => t.label.test(f.label));
  // Also recognise any explicit resume skill named directly in the question.
  const matchedResumeSkills = skills.filter((s) => s.length >= 3 && !named.some((t) => t.names.some((nm) => nm.toLowerCase() === s.toLowerCase())) && mentionsTech(f.label, [s]));
  const totalNamed = named.length + matchedResumeSkills.length;
  if (!totalNamed) return undefined;

  const isOrList = /\bor\b|\bsuch as\b|\be\.?g\.?\b|\blike\b|\bfor example\b|\bincluding\b/i.test(f.label);
  const hitNames: string[] = [];
  let misses = 0;
  for (const t of named) {
    if (mentionsTech(haystack, t.names)) hitNames.push(t.names[0]);
    else misses++;
  }
  for (const s of matchedResumeSkills) hitNames.push(s);

  if (!hitNames.length) return undefined;
  if (!isOrList && misses > 0) return undefined;
  const yes = yesNo(true, f);
  return yes ? { answer: yes, basis: `${hitNames.join(', ')} found on your resume` } : undefined;
}

/** "7+ years building software", "at least 5 years with AWS". */
const MIN_YEARS = new RegExp(`(?:\\b(?:at least|minimum(?: of)?|more than|over)\\s+(\\d{1,2}|${NUMBER_WORDS.slice(1).join('|')})\\s*\\+?|\\b(\\d{1,2})\\s*\\+)\\s*(?:years?|yrs?)\\b`, 'gi');

/** Nobody has more years in one field than in all: 4 in total is "No" to "7+ years with AWS". The rest stays a question. */
function moreYearsThanWorked(f: ResolverField, _n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const total = ctx.profile.yearsExperience;
  if (total === null || total === undefined || !isChoiceOrButtons(f) || !/\bexperience\b/i.test(f.label)) return undefined;
  // "5+ years, or 3+ with a Master's" can be met another way; a school year or an age is no work.
  if (/\bor\b[^.;]*(?:\d|\bdegree|\bequivalent|\bmaster|\bbachelor|\bph\.?d)|\bif (?:yes|so|no)\b/i.test(f.label)) return undefined;
  const wanted = [...f.label.matchAll(MIN_YEARS)].map((m) => Number(m[1] ?? m[2]) || NUMBER_WORDS.indexOf((m[1] ?? '').toLowerCase()));
  if (!wanted.length || total + 1 > Math.max(...wanted)) return undefined;
  const answer = yesNo(false, f);
  return answer ? { answer, basis: `${total} years of experience in total` } : undefined;
}

// ------------------------------------------------------------------ 3-5. location

const CURRENT_OPT = /\b(currently|presently|already)\b.*\b(in|based|located|living)\b|\b(based|located|living) in\b/i;

function situation(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!isChoice(f)) return undefined;
  const relocate = f.options!.filter((o) => /relocat/i.test(o));
  const current = f.options!.filter((o) => CURRENT_OPT.test(o) && !/relocat/i.test(o));
  if (relocate.length !== 1 || current.length !== 1) return undefined;
  const fromOpt = citiesIn(current[0], ctx);
  const fromLabel = citiesIn(f.label, ctx);
  const place = fromOpt[0] ?? fromLabel[0];
  if (!place || fromOpt.length > 1) return { answer: null };
  if (fromLabel.length && !fromLabel.includes(place)) return { answer: null };
  if (livesIn(place, ctx)) return { answer: current[0], basis: `Your profile city is ${ctx.profile.city}` };
  const reloc = relocate[0];
  if (ctx.profile.willingToRelocate === false) return { answer: null };
  if (prefers(place, ctx)) return { answer: reloc, basis: `${cap(place)} is in your preferred locations` };
  if (ctx.profile.willingToRelocate === true) return { answer: reloc, basis: 'You are willing to relocate' };
  return { answer: null };
}

const cap = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function officeAvailability(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!/\b(work|working|be|come|commute)\b/.test(n) || !/\boffice\b|\bon ?site\b|\bin ?person\b/.test(n)) return undefined;
  // "This role works from Gurugram. Are you currently based there?" asks where the user lives.
  if (/\bcurrently (?:based|located|living|residing)\b|\bare you (?:based|located)\b/.test(n)) return undefined;
  const cities = citiesIn(f.label, ctx);
  if (cities.length !== 1) return undefined;
  const place = cities[0];
  if (ctx.profile.willingToRelocate === false && !livesIn(place, ctx)) return { answer: null };
  let basis: string | null = null;
  if (livesIn(place, ctx)) basis = `Your profile city is ${ctx.profile.city}`;
  else if (prefers(place, ctx)) basis = `${cap(place)} is in your preferred locations`;
  else if (ctx.profile.willingToRelocate === true) basis = 'You are willing to relocate';
  if (!basis) return { answer: null };
  const yes = yesNo(true, f);
  return yes ? { answer: yes, basis } : { answer: null };
}

const BASED_RE = /\b(?:based|located|living|residing|reside|live)\s+(?:currently\s+)?(?:in|at|near|within)\s+(.+?)[?.!]*\s*$/i;

function currentlyBased(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  // "This is a hybrid role based in Chennai. Are you currently based in Chennai?": only the question counts.
  const asked = f.label.trim().split(/(?<=[.!)])\s+(?=[A-Z])/).filter((s) => s.endsWith('?')).pop() ?? f.label.trim();
  const m = BASED_RE.exec(asked);
  if (!m) return undefined;
  if (isChoice(f) && !yesNo(true, f)) return undefined;
  const profile = ctx.profile;
  if (!profile.city || !profile.country) return { answer: null };
  const cities = knownCities(ctx);
  const myCity = canonCity(profile.city);
  const myCountry = countryCode(profile.country);
  const parts = m[1].split(/\s+or\s+|\s*\/\s*/i).map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 5) return { answer: null };
  let matched = false;
  for (const part of parts) {
    if (normPlace(part).split(' ').length > 5) return { answer: null };
    const segs = part.split(',').map((s) => s.trim()).filter(Boolean);
    if (segs.length > 3) return { answer: null };
    const last = segs[segs.length - 1];
    const lastNorm = normPlace(last);
    const hasCityPrefix = segs.length >= 2;
    const isAmbiguousAbbr = hasCityPrefix && /^[a-z]{2}$/.test(lastNorm) && STATE_ABBRS.has(lastNorm) && countryCode(lastNorm) !== null;
    const lastIsCountry = isCountryName(last, hasCityPrefix);
    const lastIsState = !lastIsCountry && hasCityPrefix && /^[a-z]{2}$/.test(lastNorm) && STATE_ABBRS.has(lastNorm);
    const cityName = lastIsCountry || lastIsState ? segs[segs.length - 2] : last;
    const country = lastIsCountry ? countryCode(lastNorm) : null;
    if (NON_PLACES.has(normPlace(part))) continue;
    if (!cityName) {
      if (country && country === myCountry) matched = true; // bare country
      continue;
    }
    if (!isKnownCity(cityName, cities)) return { answer: null }; // region/state/unknown: cannot judge
    if (isAmbiguousAbbr && canonCity(cityName) === myCity && myCountry !== 'US' && myCountry !== countryCode(lastNorm)) {
      // e.g. "London, CA" when profile is London, GB: abbreviation collides between US state and ISO country.
      return { answer: null };
    }
    if (canonCity(cityName) === myCity && (!country || country === myCountry)) matched = true;
  }
  const basis = matched ? `Your profile city is ${profile.city}, ${profile.country}` : `You are based in ${profile.city}, ${profile.country}`;
  const ans = yesNo(matched, f);
  if (ans && !matched && !isChoice(f) && f.fieldType !== 'checkbox' && profile.willingToRelocate === true) {
    return { answer: `No, I live in ${profile.city}, but I am willing to relocate.`, basis };
  }
  return ans ? { answer: ans, basis } : { answer: null };
}

/** The job is in the city the user lives in. */
export function livesAtJob(profile: ResolverProfile, jobLocation: string | null | undefined): boolean {
  if (!profile.city || !jobLocation) return false;
  const names = CITY_ALIASES.find((g) => g.includes(normPlace(profile.city!))) ?? [normPlace(profile.city)];
  return names.some((c) => hasWord(normalizeQuestion(jobLocation), c));
}

/** "Which countries do you anticipate working in for this role?", "What city will you work from?" */
export const RE_WORK_FROM = /\b(?:country|countries|city|location)\b.*\b(?:(?:anticipate|intend|plan|expect)\w* (?:to |on )?work\w*|will you work)\b|^where (?:do|will|would) you (?:(?:plan|intend|expect)\w* (?:to |on )?)?work\w* from\b/;

/** The countries the job is in, as far as its posting says. */
function countriesOfJob(ctx: Pick<DerivedContext, 'jobLocation' | 'jobCountries'>): string[] {
  const named = [...countriesIn(ctx.jobLocation ?? '')];
  return (named.length ? named : ctx.jobCountries ?? []).filter((c) => c !== WORLDWIDE);
}

/** True when the posting names countries and the user's is not one of them. */
export function isAbroad(ctx: Pick<DerivedContext, 'jobLocation' | 'jobCountries'>, homeCountry: string | null | undefined): boolean {
  const home = countriesIn(homeCountry ?? '');
  const countries = countriesOfJob(ctx);
  return home.size > 0 && countries.length > 0 && !countries.some((c) => home.has(c));
}

/** Full years since the highest degree ended, or null when the resume gives no year. */
export function yearsSinceDegree(facts: ResumeFacts | undefined, now = new Date()): number | null {
  const end = facts?.education?.end ?? '';
  const year = yearOf(end);
  if (!year) return null;
  const written = new Date(/^\d{4}$/.test(end.trim()) ? `${year}-12-31` : end);
  // Only a year, or a month we cannot read: count from the end of that year.
  const from = Number.isNaN(written.getTime()) ? new Date(`${year}-12-31`) : written;
  const years = Math.floor((now.getTime() - from.getTime()) / (365.25 * 86_400_000));
  return years >= 0 ? years : null;
}

/** Boards write "N/A", "TBD" or a dash when a posting has no place. */
const NO_PLACE = /^[\s\-–—.]*(?:n\/?\.?a\.?|none|null|tbd|tba|unknown|not (?:specified|applicable|available)|various|multiple(?: locations)?)?[\s\-–—.]*$/i;

function workFrom(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  // "Do you plan to work remotely?" asks for a wish, which the user may have given before.
  if (!RE_WORK_FROM.test(n) || /\bwork remotely\b/.test(n)) return undefined;
  const countries = countriesOfJob(ctx);
  const home = countriesIn(ctx.profile.country ?? '');
  if (!countries.length && NO_PLACE.test(ctx.jobLocation ?? '') && /\b(?:role|position|job)\b/.test(n)) return { answer: null, final: true };
  if (!countries.length || countries.some((c) => home.has(c))) return undefined; // from home, as the profile says
  if (countries.length > 1 || /\bcity\b|\blocation\b/.test(n) || ctx.profile.willingToRelocate !== true) return { answer: null, final: true };
  const [country] = countries;
  const answer = isChoice(f)
    ? f.options!.filter((o) => { const c = countriesIn(o); return c.size === 1 && c.has(country); })
    : [cap(country)];
  return answer.length === 1 ? { answer: answer[0], basis: 'The job is there' } : { answer: null, final: true };
}

// ------------------------------------------------------------------ 6. education and latest job

const FROM_RESUME = 'From your resume';

/** The option that is the fact, or that is wholly contained in it ("Computer Science" for "Computer Science and Engineering"). */
function pickOption(fact: string, options: string[]): string | null {
  const exact = matchOption(fact, options);
  if (exact) return exact;
  const inside = options.filter((o) => hasWord(normalizeQuestion(fact), normalizeQuestion(o)));
  return inside.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** "What is the name of your current or most recent employer?" -> "current or most recent employer" */
function askedFor(n: string): string {
  return n
    .replace(/^please /, '')
    .replace(/^(?:provide|enter|share|list|state|tell us) /, '')
    .replace(/^(?:what|who|which) (?:is|was|are) /, '')
    .replace(/^(?:the )?(?:full )?name of /, '')
    .replace(/^(?:the |your )+/, '');
}

const RECENT = '(?:current|present|most recent|latest|last|previous)(?: (?:or|and) (?:your )?(?:current|present|most recent|latest|last|previous|past))?';
const EMPLOYER_RE = new RegExp(`^${RECENT}(?: | (?:place|company) of )(?:employer|company|employment|organi[sz]ation)(?: name)?$|^where have you (?:most recently|last) (?:worked|been employed)$|^where (?:are you|do you) currently (?:employed|work)(?: or (?:where )?(?:were you|did you) (?:last|previously|most recently) (?:employed|work))?$`);
const TITLE_RE = new RegExp(`^${RECENT} (?:job )?(?:title|role|position|designation)$`);
const SCHOOL_RE = /^(?:what|which) (?:university|college|school)(?: or (?:university|college|school))? (?:did you (?:last )?attend|are you (?:currently )?attending or did you last attend)\b/;

function fromResume(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const asked = askedFor(n);
  const { education: e, latestJob: job } = ctx.facts ?? {};
  // "Graduation date for your highest level of education" asks when, not what.
  if (/\bdate\b|\bwhen\b/.test(n) && !/^(?:start|end) date\b/.test(n)) return undefined;
  const say = (fact: string | null | undefined): DerivedAnswer => {
    if (!fact) return { answer: null };
    const answer = isChoice(f) ? pickOption(fact, f.options!) : fact;
    return answer ? { answer, basis: FROM_RESUME } : { answer: null };
  };
  if (/^(?:(?:name of )?(?:your )?(?:most recent |highest )?(?:school|university|college|institution)(?: or | )?)+(?: ?name| attended)?$/.test(n) || SCHOOL_RE.test(n)) return e ? say(e.school) : undefined;
  if (/^(?:your )?(?:highest )?(?:degree|qualification)(?: (?:earned|obtained|level|type))?$|\bhighest (?:level of |completed )?(?:education|degree|qualification)\b|^(?:level of education|education level|highest academic level)$/.test(asked) || /\bhighest (?:level of |completed )?(?:education|degree|qualification)\b/.test(n)) {
    if (!e?.degree) return undefined;
    const level = degreeLevel(e.degree);
    if (!isChoice(f)) return say(e.degree);
    const exact = say(e.degree);
    if (exact.answer || !level) return exact;
    const word = level.split(/['\s(]/)[0]; // Bachelor, Master, Doctor...
    const same = f.options!.filter((o) => (level.includes('M.B.A.') ? /\bM\.?B\.?A\b|business admin/i.test(o) : new RegExp(`\\b${word}`, 'i').test(o) && !/business admin|M\.?B\.?A\b|medicine|some\b/i.test(o)));
    return say(same.find((o) => o === level) ?? (same.length === 1 ? same[0] : null));
  }
  if (/^(?:discipline|major(?: field of study)?|field of study|area of study|specialization|specialisation|course of study)$/.test(asked)) return e ? say(e.field) : undefined;
  if (/^(?:year of graduation|graduation year|expected graduation year)$|^end (?:date )?year$/.test(n)) return e && isEducationKey(f, n) ? say(yearOf(e.end)) : undefined;
  if (/^start (?:date )?year$/.test(n)) return e && isEducationKey(f, n) ? say(yearOf(e.start)) : undefined;
  if (EMPLOYER_RE.test(asked)) return job ? say(job.company) : undefined;
  if (TITLE_RE.test(asked)) return job ? say(job.title) : undefined;
  return undefined;
}

/** "Start year" alone could be a job's; it counts as education only by its key or when graduation is named. */
const isEducationKey = (f: ResolverField, n: string) => /graduation/.test(n) || /^(?:start|end)-year--\d+$/.test(f.key);

/** "If located in the US, in what city and state do you reside?", required of someone who lives elsewhere. */
function locatedElsewhere(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const place = /^if (?:you (?:are|re) )?(?:currently )?(?:located|based|living|residing) in (?:the )?(.+?)(?: (?:in|please|what|which|where)\b|$)/.exec(n)?.[1];
  const home = countriesIn(ctx.profile.country ?? '');
  if (!place || !home.size || (f.fieldType !== 'text' && f.fieldType !== 'textarea')) return undefined;
  const asked = countriesIn(place === 'us' ? 'United States' : place);
  if (!asked.size || [...asked].some((c) => home.has(c))) return undefined;
  return { answer: `Not applicable, I live in ${ctx.profile.country}`, basis: `You live in ${ctx.profile.country}` };
}

const STUDYING = /^(?:are|do) you (?:\w+ ){0,2}(?:currently|presently|still) (?:\w+ ){0,3}(?:(?:full time|part time) (?:education|student)|a student|enrolled (?:in|at) (?:a |an |any )?(?:\w+ ){0,2}(?:university|college|school|degree|education))\b/;

/** "Are you currently in full-time education?" once every course on the resume has ended. */
function studying(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!STUDYING.test(n) || !ctx.facts?.studiesEnded) return undefined;
  const no = yesNo(false, f);
  return no ? { answer: no, basis: FROM_RESUME } : undefined;
}

// ------------------------------------------------------------------ 7. where the job was found, and mailing lists

export const HEARD_RE = /\bhow did you (?:first |initially )?(?:hear|find|learn|come across)\b|\bhow you heard\b|\bwhere (?:did|have) you (?:first |see or )?(?:hear|heard|find|found|learn\w*)\b/;
const CAREERS_OPTION = /\bcareers?\b.*\b(?:site|page|website|portal)\b|\b(?:site|page|website)\b.*\bcareers?\b|\bcompany (?:web ?site|page)\b|^(?:our )?(?:web ?site|careers)$|\bcareers at\b/i;

const MAILING_RE = /\bnewsletters?\b|\b(?:future|other) (?:job )?(?:openings|opportunities|roles)\b|\btalent (?:community|network|pool)\b|\bwhatsapp\b|\bmarketing\b/;
const JOINS_RE = /\b(?:opt in|email me|contact me|notify me|sign up|subscribe|join|receive|keep me)\b/;

/**
 * What the app itself knows, used only when the user has not answered the question before: an application found on the
 * company's own board was found there, and nobody is signed up to a mailing list without asking.
 */
export function fallbackAnswer(f: ResolverField, n: string, ctx: Omit<DerivedContext, 'profile'>): DerivedAnswer | null {
  if (HEARD_RE.test(n) && ctx.fromCareersPage) {
    const basis = 'Found on the company’s careers page';
    if (!isChoice(f)) return f.fieldType === 'text' || f.fieldType === 'textarea' ? { answer: 'Your careers page', basis } : null;
    const open = f.options!.filter((o) => !/\b(?:event|fair|referral|linkedin|third[- ]party|search engine)\b/i.test(o));
    const careers = open.filter((o) => CAREERS_OPTION.test(o));
    // "Acme Website", "Acme's website"
    const site = careers.length ? careers : open.filter((o) => /\bweb ?site$/i.test(o.trim()));
    // The careers page is the company's job board, so that fits when the form offers nothing closer.
    const boards = site.length ? site : open.filter((o) => /^(?:online )?job boards?$/i.test(o.trim()));
    // A list with no careers page and no job board has "Other" for it.
    const hits = boards.length ? boards : open.filter((o) => /^other$/i.test(o.trim()));
    return hits.length === 1 ? { answer: hits[0], basis } : null;
  }
  const noTexts = declineTexts(f);
  if (noTexts) return { answer: noTexts, basis: 'You are not signed up to text messages' };
  if (MAILING_RE.test(n) && JOINS_RE.test(n) && isChoice(f)) {
    const no = yesNo(false, f);
    return no ? { answer: no, basis: 'You are not signed up to mailing lists' } : null;
  }
  return null;
}

// ------------------------------------------------------------------ entry point

export function deriveAnswer(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | null {
  if (f.fieldType === 'file') return null;
  const rules = [employment, workFrom, moreYearsThanWorked, yearsInAnyOf, budgetFits, techExperience, hasTechExperience, situation, officeAvailability, locatedElsewhere, currentlyBased, fromResume, studying];
  for (const rule of rules) {
    const r = rule(f, n, ctx);
    if (r) return r;
  }
  return null;
}
