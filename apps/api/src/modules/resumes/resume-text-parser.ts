/**
 * Reads a resume's plain text into the stored contentJson shape without any AI. Used when no AI provider is set up,
 * and as the starting point until one has read the resume. Pure and total: anything it cannot place is left out, never
 * guessed, so the user sees a gap to fill rather than a wrong fact.
 */

export interface ParsedExperience { company: string; role: string; location: string; startDate: string; endDate: string; bullets: string[] }
export interface ParsedEducation { institution: string; degree: string; field: string; startDate: string; endDate: string; gpa: string }
export interface ParsedResumeText {
  personalInfo: { name: string; email: string; phone: string; location: string; linkedin: string; github: string; website: string };
  summary: string;
  experience: ParsedExperience[];
  education: ParsedEducation[];
  skills: string[];
}

type Section = 'summary' | 'experience' | 'education' | 'skills' | 'other';

const HEADINGS: [RegExp, Section][] = [
  [/^(?:professional |career |executive )?(?:summary|profile|objective)$|^about(?: me)?$/, 'summary'],
  [/^(?:work |professional |relevant |employment )?(?:experience|history)$|^(?:work|employment) (?:experience|history)$|^employment$/, 'experience'],
  [/^education(?:al)?(?: (?:background|qualifications?))?$|^academics?(?: background)?$/, 'education'],
  [/^(?:technical |core |key )?(?:skills|competencies|technologies)(?: (?:and|&) (?:tools|technologies|skills|interests))?$|^tech(?:nical)? stack$/, 'skills'],
  [/^(?:personal |academic |key |side )?projects$|^certifications?(?: (?:and|&) .+)?$|^(?:honou?rs|awards|achievements|publications|languages|interests|hobbies|volunteering|references|extracurricular(?: activities)?|open source)(?: (?:and|&) .+)?$/, 'other'],
];

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const POINT = `(?:${MONTH},?\\s*'?\\d{2,4}|\\d{1,2}/\\d{4}|(?:19|20)\\d{2})`;
const RANGE_RE = new RegExp(`(${POINT})\\s*(?:-|–|—|to|until)\\s*(${POINT}|present|current|now|ongoing|till date|to date)`, 'i');
const BULLET_RE = /^\s*(?:[•●▪◦‣∙*]|[-–—](?=\s))\s*/;
const ROLE_RE = /\b(?:engineer|developer|programmer|architect|analyst|scientist|designer|manager|lead|consultant|intern|trainee|administrator|specialist|tester|sde|swe|sre|qa|cto|director|head|founder|researcher|associate|assistant|officer|executive)\b/i;
const DEGREE_RE = /\b(?:b\.?\s?tech|m\.?\s?tech|b\.?\s?e|m\.?\s?e|b\.?\s?sc|m\.?\s?sc|b\.?\s?s|m\.?\s?s|b\.?\s?a|m\.?\s?a|bca|mca|mba|bba|ph\.?\s?d|bachelor(?:'?s)?(?: of [a-z]+)?|master(?:'?s)?(?: of [a-z]+)?|diploma)\b\.?/i;
const SCHOOL_RE = /\b(?:university|college|institute|institution|school|academy|iit|nit|iiit|bits)\b/i;

function headingOf(line: string): Section | null {
  const t = line.replace(/[:\s]+$/, '').replace(/^\s+/, '').replace(/\s+/g, ' ').toLowerCase();
  if (!t || t.length > 45) return null;
  return HEADINGS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** "a wrapped\nline" is one line again: a continuation starts in lower case and follows a line with no full stop. */
function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    if (prev && /^[a-z(]/.test(line) && !/[.:;!?]$/.test(prev) && !BULLET_RE.test(raw)) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line);
  }
  return out;
}

const pieces = (s: string): string[] =>
  s.split(/\s*(?:\||•|·|–|—|\t|\s-\s|,\s| at (?=[A-Z])| @ )\s*/).map((x) => x.replace(/^[\s,()-]+|[\s,()-]+$/g, '')).filter(Boolean);

function parseExperience(lines: string[]): ParsedExperience[] {
  const out: ParsedExperience[] = [];
  let pending: string[] = [];
  for (const line of unwrap(lines)) {
    const range = BULLET_RE.test(line) ? null : RANGE_RE.exec(line);
    if (range) {
      const current = out[out.length - 1];
      // A short unpunctuated line directly above a dated line belongs to the new job ("Acme Corp" / "Engineer, 2021 - 2023").
      let head: string[] = pending;
      if (!head.length && current?.bullets.length) {
        const last = current.bullets[current.bullets.length - 1];
        if (last.length <= 60 && !/[.;]$/.test(last) && (ROLE_RE.test(last) || pieces(line.replace(range[0], '')).length < 2)) head = [current.bullets.pop()!];
      }
      const parts = [...head.flatMap(pieces), ...pieces(line.replace(range[0], ' '))];
      const roleAt = parts.findIndex((p) => ROLE_RE.test(p));
      const role = roleAt >= 0 ? parts[roleAt] : '';
      const rest = parts.filter((_, i) => i !== roleAt);
      out.push({ company: rest[0] ?? '', role, location: rest.slice(1).join(', '), startDate: range[1].trim(), endDate: range[2].trim(), bullets: [] });
      pending = [];
      continue;
    }
    if (!out.length) { pending.push(line); continue; }
    const cur = out[out.length - 1];
    const text = line.replace(BULLET_RE, '').trim();
    // The line under a dated line can hold the missing half (the role or the company).
    if (!BULLET_RE.test(line) && !cur.bullets.length && text.length <= 60 && !/[.;]$/.test(text)) {
      if (!cur.role && ROLE_RE.test(text)) { cur.role = pieces(text)[0]; continue; }
      if (!cur.company && !ROLE_RE.test(text)) { cur.company = pieces(text)[0]; continue; }
    }
    if (text) cur.bullets.push(text);
  }
  return out;
}

function parseEducation(lines: string[]): ParsedEducation[] {
  const out: ParsedEducation[] = [];
  for (const line of unwrap(lines)) {
    const text = line.replace(BULLET_RE, '').trim();
    const range = RANGE_RE.exec(text);
    const year = range ? null : /\b(?:19|20)\d{2}\b/.exec(text);
    const gpa = /\b(?:c?gpa|percentage)\b\s*:?\s*([\d.]+\s*(?:\/\s*[\d.]+|%)?)/i.exec(text);
    let bare = text;
    for (const m of [range?.[0], year?.[0], gpa?.[0]]) if (m) bare = bare.replace(m, ' ');
    const parts = pieces(bare);
    const school = parts.find((p) => SCHOOL_RE.test(p)) ?? '';
    const degreePart = parts.find((p) => p !== school && DEGREE_RE.test(p)) ?? '';
    const field = degreePart ? (/\bin\s+(.+)$/i.exec(degreePart)?.[1] ?? parts.find((p) => p !== school && p !== degreePart && /[a-z]{4}/i.test(p)) ?? '') : '';
    const degree = degreePart.replace(/\s+in\s+.+$/i, '').trim();
    const found = { institution: school, degree, field, startDate: range?.[1] ?? '', endDate: range?.[2] ?? year?.[0] ?? '', gpa: gpa?.[1].trim() ?? '' };
    if (!Object.values(found).some(Boolean)) continue;
    const last = out[out.length - 1];
    // Another line of the same entry only fills gaps; a second school or degree starts a new entry.
    const conflicts = !last || (Object.keys(found) as (keyof ParsedEducation)[]).some((k) => found[k] && last[k]);
    if (conflicts) { if (found.institution || found.degree) out.push(found); }
    else for (const k of Object.keys(found) as (keyof ParsedEducation)[]) if (found[k]) last[k] = found[k];
  }
  return out;
}

function parseSkills(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const body = line.replace(BULLET_RE, '').replace(/^[A-Za-z &/]{2,30}:\s*/, '');
    for (const raw of body.split(/[,;|•·\t]+/)) {
      const s = raw.replace(/^[\s.-]+|[\s.]+$/g, '');
      if (!s || s.length > 40 || s.split(/\s+/).length > 5 || seen.has(s.toLowerCase())) continue;
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

export function parseResumeText(rawText: string): ParsedResumeText {
  const lines = rawText.replace(/\r/g, '').replace(/\u00a0/g, ' ').split('\n').map((l) => l.trim());
  const sections: Record<Section, string[]> = { summary: [], experience: [], education: [], skills: [], other: [] };
  const header: string[] = [];
  let current: Section | null = null;
  for (const line of lines) {
    const h = headingOf(line);
    if (h) { current = h; continue; }
    if (!line) continue;
    if (current) sections[current].push(line);
    else header.push(line);
  }

  const top = header.join('\n');
  const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(rawText)?.[0] ?? '';
  const phone = (/(?<![\w.])\+?\(?\d[\d\s().-]{7,17}\d(?!\w)/.exec(top)?.[0] ?? '').trim();
  const linkedin = /(?:https?:\/\/)?(?:[a-z]+\.)?linkedin\.com\/in\/[\w%-]+/i.exec(rawText)?.[0] ?? '';
  const github = /(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+/i.exec(rawText)?.[0] ?? '';
  const website = /https?:\/\/(?!(?:[a-z]+\.)?linkedin\.com|(?:www\.)?github\.com)[^\s|,)]+/i.exec(top)?.[0] ?? '';

  const isContact = (s: string) => /@|https?:|\.com|\d{4}/i.test(s);
  const first = header[0] ?? '';
  const nameCandidate = pieces(first)[0] ?? '';
  const name = !isContact(nameCandidate) && /^[\p{L}][\p{L}.'’ -]{1,58}$/u.test(nameCandidate) && nameCandidate.split(/\s+/).length <= 5 && !/\b(?:resume|curriculum|cv)\b/i.test(nameCandidate) ? nameCandidate : '';
  // A place only counts in its own "City, Region" piece of the contact lines.
  const place = header.flatMap((l) => l.split(/\s*(?:\||•|·|\t)\s*/)).map((s) => s.trim())
    .find((s) => s !== nameCandidate && !isContact(s) && !ROLE_RE.test(s) && /^\p{Lu}[\p{L}. ]+,\s*\p{Lu}[\p{L}. ]+(?:,\s*\p{Lu}[\p{L}. ]+)?$/u.test(s)) ?? '';

  return {
    personalInfo: { name, email, phone, location: place, linkedin, github, website },
    summary: unwrap(sections.summary).map((l) => l.replace(BULLET_RE, '')).join(' ').trim(),
    experience: parseExperience(sections.experience),
    education: parseEducation(sections.education),
    skills: parseSkills(sections.skills),
  };
}
