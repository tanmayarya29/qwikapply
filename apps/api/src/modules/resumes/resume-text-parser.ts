/**
 * Reads a resume's text into the stored contentJson shape without any AI. Used when no AI provider is set up, to fill
 * gaps an AI left, and as the starting point until one has read the resume. Pure and total: anything it cannot place is
 * left out, never guessed, so the user sees a gap to fill rather than a wrong fact.
 */
import { findPlace, isPlace, isPlainPlace } from './places';
import type { ResumeLink } from './resume-file-text';

export interface ParsedExperience { company: string; role: string; location: string; startDate: string; endDate: string; bullets: string[] }
export interface ParsedEducation { institution: string; degree: string; field: string; startDate: string; endDate: string; gpa: string }
export interface ParsedProject { name: string; url: string; description: string; bullets: string[] }
export interface ParsedCertification { name: string; issuer: string; date: string }
export interface ParsedResumeText {
  personalInfo: { name: string; email: string; phone: string; location: string; linkedin: string; github: string; website: string };
  summary: string;
  experience: ParsedExperience[];
  education: ParsedEducation[];
  skills: string[];
  projects: ParsedProject[];
  certifications: ParsedCertification[];
}
export interface ResumeHints { links?: ResumeLink[]; largest?: string }

type Section = 'contact' | 'summary' | 'experience' | 'education' | 'skills' | 'projects' | 'certifications' | 'other';

const HEADINGS: [RegExp, Section][] = [
  [/^(?:contact|contacts|contact (?:me|info|information|details)|personal (?:info|information|details)|details)$/, 'contact'],
  [/^(?:professional |career |executive |personal )?(?:summary|profile|objective|statement|overview)$|^about(?: me)?$|^(?:career|professional) (?:goal|highlights)$/, 'summary'],
  [/^(?:work |professional |relevant |employment |industry |internship |career )?(?:experiences?|history)(?: (?:and|&) (?:internships?|projects|achievements))?$|^(?:work|employment|career) (?:experience|history)$|^(?:professional |work )?employment$|^internships?(?: experience)?$|^experience summary$|^work$/, 'experience'],
  [/^education(?:al)?(?: (?:background|qualifications?|details|history))?(?: (?:and|&) .+)?$|^academics?(?: (?:background|details|qualifications?|profile|history))?$|^(?:academic )?qualifications?$/, 'education'],
  [/^(?:technical |core |key |professional |tech |it |relevant |programming |computer )?(?:skills?|competenc(?:y|ies)|technologies|proficienc(?:y|ies)|expertise|strengths)(?: (?:set|summary|highlights))?(?: (?:and|&) .+)?$|^tech(?:nical|nology)? stack$|^skillset$|^tools(?: (?:and|&) technologies)?$|^areas of expertise$|^languages (?:and|&) (?:tools|technologies|frameworks)$/, 'skills'],
  [/^(?:personal |academic |key |side |major |notable |selected |relevant |open source )?projects?(?: (?:work|experience|undertaken))?(?: (?:and|&) .+)?$/, 'projects'],
  // "Online Courses & Certifications", "Achievements and Certifications"
  [/^(?:[a-z]+ ){0,2}(?:(?:and|&) )?(?:certifications?|certificates|licen[sc]es?|courses|trainings?)(?: (?:and|&) .+)?$/, 'certifications'],
  [/^(?:honou?rs|awards?|achievements?|accomplishments?|publications?|languages|languages known|interests|hobbies|volunteering|volunteer (?:work|experience)|references?|extra ?curricular(?: activities)?|co curricular activities|activities|open source(?: contributions)?|leadership(?: experience)?|positions? of responsibility|relevant coursework|coursework|declaration|links|social|profiles?|coding profiles?|patents|research|strengths and weaknesses)(?: (?:and|&) .+)?$/, 'other'],
];

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const YEAR = "(?:(?:19|20)\\d{2}|['’]\\d{2})";
const POINT = `(?:(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?${MONTH}[,\\s-]*(?:${YEAR}|\\d{2}(?!\\d))|\\d{1,2}[/.](?:19|20)\\d{2}|(?:19|20)\\d{2}[-/]\\d{1,2}(?!\\d)|(?:19|20)\\d{2})`;
const OPEN_END = "present|current(?:ly working)?|now|ongoing|till date|till now|to date|today";
const RANGE_RE = new RegExp(`(?<![\\w/])(?:(${POINT})\\s*(?:-+|–|—|−|~|to|until|till)\\s*(${POINT}|${OPEN_END})|since\\s+(${POINT})|(${POINT})\\s+(${OPEN_END}))(?!\\w)`, 'i');
const POINT_RE = new RegExp(`(?<![\\w/])${POINT}(?![\\w/])`, 'i');
const BULLET_RE = /^\s*(?:[•●▪◦‣∙*■□◆➢➤►▶✓✔»○·§]|[-–—−](?=\s)|o(?=\s+[A-Z]))\s*/;
const ROLE_RE = /\b(?:engineer|developer|programmer|architect|analyst|scientist|designer|manager|lead|consultant|intern(?:ship)?|trainee|apprentice|administrator|specialist|tester|sde|sdet|swe|sre|qa|cto|ceo|director|head|(?:co-?)?founder|researcher|associate|assistant|officer|executive|freelancer?|contractor|coordinator|technician|mentor|instructor|teacher|writer|devops|(?:full|front|back)[- ]?(?:stack|end)|vice president|vp|member of technical staff|mts)\b/i;
const DEGREE_RE = /\b(?:b\.?\s?tech|m\.?\s?tech|b\.?\s?e|m\.?\s?e|b\.?\s?sc|m\.?\s?sc|b\.?\s?s|m\.?\s?s|b\.?\s?a|m\.?\s?a|b\.?\s?com|m\.?\s?com|bca|mca|mba|bba|pgdm|ph\.?\s?d|bachelors?(?:['’]s?)?(?: (?:of|in) [a-z]+)?|masters?(?:['’]s?)?(?: (?:of|in) [a-z]+)?|diploma|associate degree|higher secondary|senior secondary|secondary|intermediate|matriculation|hsc|ssc|class (?:x|xii|10|12)(?:th)?|(?:10|12)th)\b\.?/i;
const SCHOOL_RE = /\b(?:university|universit[äéàa]t?|college|institute|institution|school|academy|polytechnic|vidyalaya|vidyapeeth|iit|nit|iiit|bits|vit|mit|srm)\b/i;

/** Letters and "&" only, so decorated headings ("— EXPERIENCE —", "Skills:") are still seen. */
const plainHeading = (line: string) => line.replace(/[^\p{L}&]+/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

function headingOf(line: string): Section | null {
  if (line.length > 60 || /[.,;]\s*\S/.test(line) || BULLET_RE.test(line) || /\d/.test(line)) return null;
  // "Skills: Java, Go" is a line with content, not a heading.
  if (/:\s*\S/.test(line)) return null;
  const t = plainHeading(line);
  return t ? (HEADINGS.find(([re]) => re.test(t))?.[1] ?? null) : null;
}

/** "a wrapped\nline" is one line again: a continuation starts in lower case and follows a line with no full stop. */
function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    // A bullet on a line of its own belongs to the text after it.
    if (prev && !prev.replace(BULLET_RE, '').trim()) { out[out.length - 1] = `${prev} ${line}`; continue; }
    if (prev && !BULLET_RE.test(raw) && /^[a-z(&]/.test(line) && !/[.:;!?]$/.test(prev) && !RANGE_RE.test(prev)) out[out.length - 1] = /[a-z]-$/.test(prev) ? prev.slice(0, -1) + line : `${prev} ${line}`;
    else out.push(line);
  }
  return out;
}

const trimPiece = (x: string) => x.replace(/^[\s,()|-]+|[\s,(|-]+$/g, '').replace(/^([^(]*)\)$/, '$1').trim();
const pieces = (s: string): string[] =>
  s.split(/\s*(?:\||•|·|–|—|\t|;|\s-\s|,\s| at (?=[A-Z])| @ )\s*/).map(trimPiece).filter(Boolean);
/** Like pieces, but "Pune, India" stays whole. */
const blocks = (s: string): string[] => s.split(/\s*(?:\||•|·|–|—|\t|\s-\s)\s*/).map(trimPiece).filter(Boolean);

// ------------------------------------------------------------------ experience

function rangeOf(line: string): { text: string; start: string; end: string } | null {
  const m = RANGE_RE.exec(line);
  if (!m) return null;
  return { text: m[0], start: (m[1] ?? m[3] ?? m[4]).trim(), end: (m[2] ?? (m[3] ? 'Present' : m[5])).trim() };
}

/** Fills the empty parts of a job from the words of its heading lines. */
function placeHead(job: ParsedExperience, text: string) {
  const places: string[] = [];
  const rest: string[] = [];
  for (const b of blocks(text.replace(/\(\s*\)/g, ' '))) (isPlainPlace(b) || /^(?:remote|hybrid|on-?site)$/i.test(b) ? places : rest).push(b);
  const parts = rest.flatMap(pieces).filter((p) => !/^(?:full[- ]?time|part[- ]?time|contract|\d+\s*(?:mos?|months?|yrs?|years?).*)$/i.test(p));
  const last = parts[parts.length - 1];
  if (parts.length > 1 && isPlace(last)) places.push(parts.pop()!);
  const roleAt = job.role ? -1 : parts.findIndex((p) => ROLE_RE.test(p));
  if (roleAt >= 0) job.role = parts.splice(roleAt, 1)[0];
  // "Backend" + "Engineer, Payments": what is left names the company, then the place.
  if (!job.company && parts.length) job.company = parts.shift()!;
  if (!job.location && (places.length || parts.length)) job.location = [...parts, ...places].filter((p, i, a) => a.indexOf(p) === i).join(', ');
}

/** "Designation: Engineer" says what it is; the words after the label are enough to place it. */
const JOB_LABEL = /^\s*(?:name of (?:the )?)?(?:organi[sz]ation|company|employer|designation|role|position|job title|title|duration|period|tenure|location)(?: name)?\s*[:–-]\s*/i;

function parseExperience(lines: string[]): ParsedExperience[] {
  const all = unwrap(lines).map((l) => l.replace(JOB_LABEL, ''));
  let lead = -1; // how many heading lines stand above the dates, learnt from the first job
  const marked = all.some((l) => BULLET_RE.test(l));
  const dated = (l: string) => (BULLET_RE.test(l) ? null : rangeOf(l.length > 160 ? '' : l));
  const short = (l: string) => l.length <= 90 && !/[.;]$/.test(l.replace(/\b(?:ltd|inc|co|corp|pvt|llc)\.$/i, ''));
  const out: ParsedExperience[] = [];
  let plain: string[] = [];
  let open = false; // still reading the heading lines of the latest job

  const toBullets = (job: ParsedExperience, texts: string[]) => {
    for (const t of texts) {
      if (marked && job.bullets.length) job.bullets[job.bullets.length - 1] += ` ${t}`; // the wrapped end of a bullet
      else job.bullets.push(t);
    }
  };

  for (const line of all) {
    const range = dated(line);
    if (range) {
      const own = line.replace(range.text, '\t').replace(/\(\s*\)/g, ' ');
      const words = blocks(own).flatMap(pieces).filter((p) => !isPlace(p));
      const prev = out[out.length - 1];
      // Heading lines above the dated one: both when it holds only the dates, else the one directly above.
      let take = 0;
      const wanted = !words.length ? 2 : words.length < 2 && !(words[0] && /\bat\b|@/.test(own)) ? 1 : 0;
      if (lead < 0) lead = plain.length;
      const needs = Math.min(wanted, lead);
      while (take < needs && take < plain.length && short(plain[plain.length - 1 - take])) take++;
      // Without bullet marks, a full sentence above is the previous job's text, and so is a line when this one is complete.
      const head = take ? plain.slice(-take) : [];
      const before = plain.slice(0, plain.length - head.length);
      if (prev) toBullets(prev, before);
      const job: ParsedExperience = { company: '', role: '', location: '', startDate: range.start, endDate: range.end, bullets: [] };
      placeHead(job, own);
      for (const h of [...head].reverse()) placeHead(job, h);
      out.push(job);
      plain = [];
      open = true;
      continue;
    }
    const text = line.replace(BULLET_RE, '').trim();
    if (!text) continue;
    const job = out[out.length - 1];
    if (BULLET_RE.test(line)) {
      if (!job) continue;
      if (plain.length) { toBullets(job, plain); plain = []; }
      job.bullets.push(text);
      open = false;
      continue;
    }
    // The line under a dated line can hold the missing half (the role, the company or the place).
    if (job && open && short(text) && text.length <= 80 && (!job.role ? ROLE_RE.test(text) : !job.company ? !/^(?:tech|tools|environment)\b/i.test(text) : false)) {
      placeHead(job, text);
      if (job.role && job.company) open = false;
      continue;
    }
    if (job && open && !job.location && isPlace(text)) { job.location = text; continue; }
    open = false;
    if (marked || !job) plain.push(text);
    else if (short(text) && text.length <= 60) plain.push(text); // may be the next job's heading
    else { toBullets(job, plain); plain = []; job.bullets.push(text); }
  }
  if (out.length) toBullets(out[out.length - 1], plain);
  return out.filter((e) => e.role || e.company);
}

// ------------------------------------------------------------------ education

const TABLE_HEAD = /^(?:(?:s\.?\s?no\.?|degrees?|course|class|examination|exam|qualification|stream|institut(?:e|ion)|school|college|university|board|name|of|the|and|year|passing|percentage|cgpa|gpa|marks|grade|result|%)[\s/|()&.]*){2,}$/i;
/** Short degree names with the subject straight after them: "MSc Computer Science", "B.E. (Computer)". */
const SHORT_DEGREE = /^((?:b|m)\.?\s?(?:tech|e|sc|s|a|com|ca|ba)\b\.?|bca|mca|mba|bba|ph\.?\s?d\.?|diploma)\s+(?:in\s+)?(?=[(\p{Lu}])(.+)$/iu;

function parseEducation(lines: string[]): ParsedEducation[] {
  const out: ParsedEducation[] = [];
  for (const line of unwrap(lines)) {
    const text = line.replace(BULLET_RE, '').trim();
    if (TABLE_HEAD.test(text)) continue;
    const range = rangeOf(text);
    const point = range ? null : POINT_RE.exec(text);
    const gpa = /\b(?:c?gpa|sgpa|percentage|score|marks|aggregate)\b\s*[:–-]?\s*([\d.]+\s*(?:\/\s*[\d.]+|%)?)/i.exec(text) ?? /(?<![\d.])(\d{2}(?:\.\d+)?\s*%|\d\.\d{1,2}\s*\/\s*10|\d\.\d{1,2}\s*\/\s*4(?:\.0)?)/.exec(text);
    let bare = text;
    for (const m of [range?.text, gpa?.[0], point?.[0]]) if (m) bare = bare.replace(m, '\t');
    // A table row whose cells stand close together: "B.E. (Computer) Example College".
    bare = bare.replace(/^((?:b|m)\.?\s?(?:tech|e|sc|s|a|com)\.?\s*\([^)]+\))\s+(?=\p{Lu})/iu, '$1\t');
    const whole = blocks(bare);
    const school = whole.flatMap((b) => (SCHOOL_RE.test(b) && !DEGREE_RE.test(b) && b.split(',').length <= 2 ? [b.split(/,\s/).slice(0, isPlace(b.split(/,\s/).slice(1).join(', ')) ? 1 : 2).join(', ')] : pieces(b))).find((p) => SCHOOL_RE.test(p) && !/^(?:higher|senior)? ?secondary school(?: certificate)?$/i.test(p)) ?? '';
    const parts = pieces(bare);
    let degreePart = parts.find((p) => !school.includes(p) && DEGREE_RE.test(p)) ?? '';
    const short = SHORT_DEGREE.exec(degreePart);
    if (short) degreePart = `${short[1]} in ${short[2].replace(/^\(([^)]*)\)?$/, '$1')}`;
    const inField = /\s+(?:in|of)\s+([^()]+?)(?:\s*\([^)]*\))?$/i.exec(degreePart.replace(/\b(bachelors?|masters?|doctor)(?:['’]s?)?\s+of\s+[a-z]+/i, 'X'));
    const bracket = /\(([^)]{4,60})\)?$/.exec(degreePart)?.[1];
    const field = !degreePart ? '' : (inField?.[1] ?? bracket ?? parts.find((p) => !school.includes(p) && p !== degreePart && /[a-z]{4}/i.test(p) && !isPlace(p) && !/^(?:c?gpa|percentage|expected|graduated|coursework|relevant)/i.test(p)) ?? '').trim();
    const degree = degreePart.replace(/\s+in\s+.+$/i, '').replace(/\s*\([^)]*\)?$/, '').trim();
    const found = { institution: school, degree, field, startDate: range?.start ?? '', endDate: range?.end ?? point?.[0] ?? '', gpa: gpa?.[1].trim() ?? '' };
    if (!Object.values(found).some(Boolean)) continue;
    const last = out[out.length - 1];
    // Another line of the same entry only fills gaps; a second school or degree starts a new entry.
    const conflicts = !last || (Object.keys(found) as (keyof ParsedEducation)[]).some((k) => found[k] && last[k]);
    if (conflicts) { if (found.institution || found.degree) out.push(found); }
    else for (const k of Object.keys(found) as (keyof ParsedEducation)[]) if (found[k]) last[k] = found[k];
  }
  return out;
}

// ------------------------------------------------------------------ skills, projects, certifications

function parseSkills(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of unwrapLists(lines)) {
    const body = line.replace(BULLET_RE, '').replace(/^[\p{L}\d &/().+-]{2,45}(?::|\s+[-–]\s)\s*/u, '');
    // Commas inside brackets do not split: "AWS (EC2, S3)".
    for (const raw of body.split(/[,;|•·\t]+(?![^(]*\))/)) {
      const s = raw.replace(/^(?:and|&)\s+/i, '').replace(/^[\s.-]+|[\s.]+$/g, '');
      if (!s || s.length > 45 || s.split(/\s+/).length > 5 || /:$/.test(raw.trim()) || seen.has(s.toLowerCase())) continue;
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

/** A list that runs over the end of a line ("Java, Spring\nBoot, Kafka") is joined where the comma says so. */
function unwrapLists(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev && /,$/.test(prev) && !/^[^,]{2,45}:/.test(line)) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line);
  }
  return out;
}

function parseProjects(lines: string[], links: ResumeLink[]): ParsedProject[] {
  const all = unwrap(lines);
  const marked = all.some((l) => BULLET_RE.test(l));
  const out: ParsedProject[] = [];
  for (const line of all) {
    const text = line.replace(BULLET_RE, '').trim();
    const last = out[out.length - 1];
    const isTitle = !BULLET_RE.test(line) && text.length <= 110 && !/[.;]$/.test(text) && (marked || !last || !!last.bullets.length || !!last.description) && !/^(?:tech(?:nolog(?:y|ies)| stack)?|tools|link|github|live|demo|role)\b/i.test(text);
    if (isTitle && (!last || last.bullets.length || last.description || !marked)) {
      const name = blocks(text.replace(rangeOf(text)?.text ?? '\u0000', '\t').replace(/https?:\/\/\S+/g, ' '))[0]?.replace(/\s*:.*$/, '').replace(/\s*\[?\(?(?:link|github|live|demo)\)?\]?$/i, '') ?? '';
      if (!name) continue;
      const url = /https?:\/\/[^\s|,)]+/i.exec(text)?.[0] ?? links.find((l) => l.text && l.text.toLowerCase() === name.toLowerCase())?.url ?? '';
      const after = /^[^:]{2,60}:\s+(.{20,})$/.exec(text)?.[1] ?? '';
      out.push({ name, url, description: after, bullets: [] });
    } else if (last) {
      if (BULLET_RE.test(line)) last.bullets.push(text);
      else if (last.bullets.length) last.bullets[last.bullets.length - 1] += ` ${text}`;
      else last.description = `${last.description} ${text}`.trim();
    }
  }
  return out;
}

function parseCertifications(lines: string[]): ParsedCertification[] {
  return unwrap(lines).flatMap((line) => {
    const text = line.replace(BULLET_RE, '').trim();
    if (text.length < 4 || text.length > 160) return [];
    const date = (rangeOf(text)?.text ?? POINT_RE.exec(text)?.[0]) || '';
    const [name, issuer] = blocks(date ? text.replace(date, '\t') : text);
    return name && /\p{L}{2}/u.test(name) ? [{ name, issuer: issuer ?? '', date }] : [];
  });
}

// ------------------------------------------------------------------ who it is

const NAME_WORDS = /^\p{Lu}[\p{L}.'’-]*(?:\s+(?:\p{Lu}[\p{L}.'’-]*|bin|al|de|da|van|von|der|den|la|el)){0,4}$/u;
const NOT_A_NAME = /\b(?:resume|curriculum|vitae|cv|page|contact|summary|skills|india|address|phone|email|linkedin|github|portfolio|website)\b/i;

function findName(lines: string[], email: string, largest: string): string {
  const mailbox = email.split('@')[0].toLowerCase().replace(/[^a-z]/g, '');
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '');
  const candidates: { text: string; score: number }[] = [];
  const consider = (raw: string, base: number) => {
    const text = raw.replace(/^name\s*[:–-]\s*/i, '').replace(/,?\s+(?:ph\.?d|mba|b\.?tech|m\.?tech)\.?$/i, '').replace(/^(?:mr|ms|mrs|dr|er)\.?\s+(?=\p{Lu})/iu, '').trim();
    const words = text.split(/\s+/);
    if (text.length < 3 || text.length > 60 || !NAME_WORDS.test(text) || NOT_A_NAME.test(text) || ROLE_RE.test(text) || headingOf(text) || isPlace(text) || SCHOOL_RE.test(text)) return;
    let score = base;
    if (largest && norm(largest) === norm(text)) score += 4;
    else if (largest && norm(largest).includes(norm(text)) && words.length > 1) score += 2;
    // "asha.verma@…" says who Asha Verma is.
    if (mailbox) score += 3 * words.filter((w) => norm(w).length >= 3 && mailbox.includes(norm(w))).length;
    if (words.length === 1 && score < 4) return; // one word needs more than its position
    candidates.push({ text, score });
  };
  lines.slice(0, 40).forEach((l, i) => {
    const labelled = /^name\s*[:–-]/i.test(l);
    // Past the first lines, only something the email or the type size supports counts.
    const base = labelled ? 6 : i === 0 ? 3 : i < 4 ? 2 : -2;
    consider(l, base);
    for (const p of blocks(l)) if (p !== l) consider(p, base);
  });
  if (largest) consider(largest, 1);
  // A first and last name set on two lines.
  for (let i = 0; i < Math.min(lines.length - 1, 12); i++) {
    if ([lines[i], lines[i + 1]].every((l) => /^\p{Lu}[\p{L}'’-]+$/u.test(l)) && !headingOf(lines[i + 1])) consider(`${lines[i]} ${lines[i + 1]}`, i === 0 ? 3 : 0);
  }
  const best = candidates.sort((a, b) => b.score - a.score || b.text.length - a.text.length)[0];
  return best && best.score >= 2 ? best.text : '';
}

const SOCIAL = /(?:^|\.)(?:linkedin|github|gitlab|bitbucket|leetcode|hackerrank|hackerearth|codechef|codeforces|geeksforgeeks|kaggle|twitter|x|facebook|instagram|youtube|medium|stackoverflow|google|whatsapp|wa|credly|coursera|udemy|npmjs|play|apps)\.(?:com|org|net|me|co|io)$/i;
const SITE_LABEL = /portfolio|website|web ?site|personal|homepage|blog/i;

function findLinks(text: string, top: string, links: ResumeLink[]) {
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const flat = links.map((l) => l.url);
  const pick = (re: RegExp, sources: string[]) => sources.map((s) => re.exec(s)?.[0]).find(Boolean) ?? '';
  const linkedin = pick(/(?:https?:\/\/)?(?:[a-z]+\.)?linkedin\.com\/(?:in|pub)\/[\p{L}\p{N}%_-]+/iu, [...flat, text]);
  // The account, not one of its projects; an account link wins over a project link.
  const accounts = links.filter((l) => /^https?:\/\/(?:www\.)?github\.com\/[\w-]+\/?(?:[?#].*)?$/i.test(l.url)).map((l) => l.url);
  const githubText = /(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+/i;
  const github = pick(githubText, [...accounts, top, ...links.filter((l) => /^git ?hub$/i.test(l.text)).map((l) => l.url), text]) || (/(?:https?:\/\/)?(?:www\.)?gitlab\.com\/[\w-]+/i.exec(top)?.[0] ?? '');
  const own = links.filter((l) => host(l.url) && !SOCIAL.test(host(l.url)));
  const inTop = own.filter((l) => l.top || (l.text && top.includes(l.text)));
  const website =
    own.find((l) => SITE_LABEL.test(l.text))?.url ??
    (/https?:\/\/[^\s|,)]+/gi.exec(top.replace(/https?:\/\/(?:[\w-]+\.)*(?:linkedin|github|gitlab|leetcode|medium|twitter|x|hackerrank)\.com\S*/gi, ' '))?.[0]) ??
    inTop[0]?.url ??
    /(?<![@\w./-])(?:www\.)?[a-z0-9][a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:dev|me|tech|app|site|xyz|online|page|vercel\.app|netlify\.app|github\.io)(?![\w@])(?:\/[^\s|,)]*)?/i.exec(top)?.[0] ??
    '';
  return { linkedin, github, website };
}

/** Years of experience the person states themselves ("3+ years of experience"); null when they do not. */
export function statedYears(text: string): number | null {
  const m = /(?<![\d.])(\d{1,2})(?:\.\d)?\s*\+?\s*(?:years?|yrs?)(?:['’])?\s+(?:of\s+)?(?:[\w-]+\s+){0,4}?experience\b/i.exec(text) ?? /\bexperience\s*(?:of|:)\s*(\d{1,2})(?:\.\d)?\s*\+?\s*(?:years?|yrs?)/i.exec(text);
  const n = m ? Number(m[1]) : NaN;
  return n <= 50 ? n : null;
}

export function parseResumeText(rawText: string, hints: ResumeHints = {}): ParsedResumeText {
  const lines = rawText.replace(/\r/g, '').replace(/\u00a0/g, ' ').split('\n').map((l) => l.trim());
  const links = hints.links ?? [];
  const sections: Record<Section, string[]> = { contact: [], summary: [], experience: [], education: [], skills: [], projects: [], certifications: [], other: [] };
  const header: string[] = [];
  let current: Section | null = null;
  for (const line of lines) {
    const h = headingOf(line);
    if (h) { current = h; continue; }
    if (!line) continue;
    const inline = /^([^:]{4,40}):\s*(\S.*)$/.exec(line);
    const inlineSection = inline && current !== 'skills' && current !== 'experience' && current !== 'projects' ? headingOf(inline[1]) : null;
    if (inlineSection && inlineSection !== 'other' && inlineSection !== 'contact') { current = inlineSection; sections[current].push(inline![2]); continue; }
    if (current) sections[current].push(line);
    else header.push(line);
  }

  const contact = [...header, ...sections.contact];
  const top = contact.join('\n');
  // PDFs can break an address at the @ or show it as "name @ host".
  const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(rawText)?.[0].replace(/\.$/, '') ?? '';
  const phoneRe = /(?<![\w./-])(?:\+|\(\+?\d|\d)[\d\s().-]{7,18}\d(?![\w/])/g;
  const phones = (s: string) => [...s.matchAll(phoneRe)].map((m) => m[0].trim()).filter((p) => { const d = p.replace(/\D/g, ''); return d.length >= 9 && d.length <= 15 && !RANGE_RE.test(p) && !/^(?:19|20)\d{2}\D+(?:19|20)\d{2}$/.test(p); });
  const labelled = /(?:phone|mobile|mob|cell|contact|tel)[^\n\d+]{0,20}([+(\d][^\n]{8,30})/i.exec(rawText)?.[1] ?? '';
  const phone = phones(top)[0] ?? phones(labelled)[0] ?? '';

  const found = findLinks(rawText, top, links);
  const name = findName(lines.filter(Boolean), email, hints.largest ?? '');
  const labelledPlace = /^(?:address|location|based in|current location|city)\s*[:–-]\s*(.+)$/im.exec(top)?.[1];
  const place = (labelledPlace && findPlace([labelledPlace])) || findPlace(contact.filter((l) => l !== name));

  return {
    personalInfo: { name, email, phone, location: place, ...found },
    summary: unwrap(sections.summary).map((l) => l.replace(BULLET_RE, '')).join(' ').trim(),
    experience: parseExperience(sections.experience),
    education: parseEducation(sections.education),
    skills: parseSkills(sections.skills),
    projects: parseProjects(sections.projects, links),
    certifications: parseCertifications(sections.certifications),
  };
}
