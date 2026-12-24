/**
 * Answers derived from EVIDENCE rather than stored directly: work history, where the candidate lives,
 * what is (not) on the resume, and standing consent. Pure, no I/O.
 *
 * Rule of thumb (same as the resolver): never invent. Anything without evidence returns no answer,
 * and the question goes to the user. For choice fields only an exact option label is ever returned.
 *
 * Rule order (first rule that recognises the question owns it):
 *   1. privacy-notice acknowledgement  -> only with the standing consent flag extra.acknowledgePrivacyNotices
 *   2. "ever employed by <posting company>" -> "never" option / "No" when the company is not in the work history
 *   3. "years of experience in <named technology>" -> "None" when no named technology appears on the resume
 *      (otherwise the question is blocked from the generic years-of-experience rule)
 *   4. "present in <city>, what best describes your situation" (current / relocate / remote-only options)
 *   5. "able to work from our <city> office" -> Yes with city / preferred-location / relocation evidence
 *   6. "currently based in <places>" Yes/No
 */
import {
  YES_RE,
  countryCode,
  isChoice,
  isPrivacyAck,
  normalizeQuestion,
  yesNo,
} from './answer-resolver';
import type { ResolverField, ResolverProfile } from './answer-resolver';

export interface DerivedContext {
  profile: ResolverProfile;
  /** The posting's company. */
  companyName?: string | null;
  /** Full text of the master resume (skills, experience, projects). */
  resumeText?: string | null;
  /** experience[].company from the master resume. */
  resumeCompanies?: string[];
  /** JobPreference.locations, parsed. */
  preferredLocations?: string[];
}

export interface DerivedAnswer {
  answer: string | null;
  basis?: string;
  /** The question was recognised but has no evidence: do not fall through to generic profile rules. */
  block?: boolean;
}

// ------------------------------------------------------------------ places

const CITY_ALIASES: string[][] = [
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

const isCountryName = (s: string) => countryCode(normPlace(s)) !== null;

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

// ------------------------------------------------------------------ 1. privacy acknowledgement

function privacyAck(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!isPrivacyAck(n)) return undefined;
  const extra = ctx.profile.extra;
  const ok = !!extra && typeof extra === 'object' && (extra as Record<string, unknown>).acknowledgePrivacyNotices === true;
  if (!ok) return { answer: null, block: true };
  const basis = 'You allowed us to acknowledge privacy notices';
  if (f.fieldType === 'checkbox') return { answer: 'true', basis };
  if (!isChoice(f)) return { answer: 'Yes', basis };
  const opts = f.options!.filter((o) => !/^n\/?a$/i.test(o.trim()));
  if (opts.length === 1 && /^(yes|i (acknowledge|agree|have read|understand|accept)|acknowledge|agree|accept)/i.test(opts[0].trim())) {
    return { answer: opts[0], basis };
  }
  const yes = yesNo(true, f);
  return yes ? { answer: yes, basis } : { answer: null, block: true };
}

// ------------------------------------------------------------------ 2. employment history

const LEGAL_SUFFIX = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|gmbh|pvt|plc|ag|sa|bv)\b/g;
const normCompany = (s: string) => normalizeQuestion(s).replace(LEGAL_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
const hasWord = (haystack: string, needle: string) => !!needle && ` ${haystack} `.includes(` ${needle} `);

function inWorkHistory(company: string, ctx: DerivedContext): boolean {
  const c = normCompany(company);
  for (const h of ctx.resumeCompanies ?? []) {
    const hn = normCompany(h);
    if (hn && (hn === c || hasWord(hn, c) || hasWord(c, hn))) return true;
  }
  // Anywhere else on the resume (projects, summary) counts as a connection too: be conservative.
  return hasWord(normalizeQuestion(ctx.resumeText ?? ''), c);
}

function employment(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  const company = ctx.companyName ? normCompany(ctx.companyName) : '';
  if (!company || !hasWord(n, company)) return undefined;
  if (!/\b(employ\w*|worked|work for|work at|contract\w*|consult\w*|interned|intern at|services)\b/.test(n)) return undefined;
  if (/\b(relative|family|spouse|partner|friend|government|public official|referr\w*)\b/.test(n)) return undefined;
  if (!(ctx.resumeCompanies ?? []).length) return { answer: null }; // no work history on file: no evidence either way

  const display = ctx.companyName!.trim();
  if (!inWorkHistory(display, ctx)) {
    const basis = `${display} not in your work history`;
    const never = isChoice(f)
      ? f.options!.filter((o) => /\bnever\b/i.test(o) && /\b(employ\w*|work\w*|contract\w*|consult\w*)\b/i.test(o))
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

// ------------------------------------------------------------------ 3. technology experience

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

function techExperience(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | undefined {
  if (!/\byears?\b/.test(n) || !/\bexperience\b/.test(n)) return undefined;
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

// ------------------------------------------------------------------ 4-6. location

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
  const m = BASED_RE.exec(f.label.trim());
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
    const lastIsCountry = isCountryName(last);
    const cityName = lastIsCountry ? segs[segs.length - 2] : last;
    const country = lastIsCountry ? countryCode(normPlace(last)) : null;
    if (NON_PLACES.has(normPlace(part))) continue;
    if (!cityName) {
      if (country && country === myCountry) matched = true; // bare country
      continue;
    }
    if (!isKnownCity(cityName, cities)) return { answer: null }; // region/state/unknown: cannot judge
    if (canonCity(cityName) === myCity && (!country || country === myCountry)) matched = true;
  }
  const basis = matched ? `Your profile city is ${profile.city}, ${profile.country}` : `You are based in ${profile.city}, ${profile.country}`;
  const ans = yesNo(matched, f);
  return ans ? { answer: ans, basis } : { answer: null };
}

// ------------------------------------------------------------------ entry point

export function deriveAnswer(f: ResolverField, n: string, ctx: DerivedContext): DerivedAnswer | null {
  if (f.fieldType === 'file') return null;
  const rules = [privacyAck, employment, techExperience, situation, officeAvailability, currentlyBased];
  for (const rule of rules) {
    const r = rule(f, n, ctx);
    if (r) return r;
  }
  return null;
}
