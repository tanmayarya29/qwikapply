import { extractSkills, skillLabel } from '../matching/rules-match';
import { alignBullets } from './resume-grounding';
import { fromStructured, toStructured, type StructuredResume } from './resume-structured';

/**
 * Keeps a tailored resume at least as good a match as the user's own: recruiters' systems search resumes for the skills
 * the posting names, and models tend to shorten the skills list and drop bullets. Nothing here adds a word of its own.
 */

const textOf = (r: StructuredResume): string =>
  [
    r.summary,
    ...r.experience.flatMap((e) => [e.title, ...e.bullets]),
    ...r.projects.flatMap((p) => [p.name, p.description, ...p.bullets]),
    ...r.certifications.map((c) => c.name),
    // One a line, so that a skill is not read together with the next one.
    ...r.skills,
  ].join('\n');

export interface SkillsAsked { asked: string[]; named: string[]; missing: string[] }

/** The skills a posting names, and which of them this resume names too. */
export function skillsAsked(jobText: string, content: unknown): SkillsAsked {
  const asked = [...extractSkills(jobText)];
  const have = extractSkills(textOf(toStructured(content)));
  return { asked: asked.map(skillLabel), named: asked.filter((s) => have.has(s)).map(skillLabel), missing: asked.filter((s) => !have.has(s)).map(skillLabel) };
}

const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim();

/** The user's bullets that name a skill the posting asks for stay, in their own words where a new wording lost the skill. */
function keepBullets(own: string[], tailored: string[], asked: ReadonlySet<string>): string[] {
  const wanted = (s: string) => [...extractSkills(s)].filter((x) => asked.has(x));
  const from = alignBullets(tailored, own);
  const out = tailored.map((b, i) => {
    const source = own[from[i]];
    if (source === undefined) return b;
    const now = extractSkills(b);
    return wanted(source).every((s) => now.has(s)) ? b : source;
  });
  own.forEach((b, i) => {
    if (!from.includes(i) && wanted(b).length) out.push(b);
  });
  return out;
}

/** Both are stored resume contents. Returns the tailored one with everything the posting asks for that the user's own names. */
export function keepWhatTheJobAsks(ownContent: unknown, tailoredContent: unknown, jobText: string): unknown {
  const own = toStructured(ownContent);
  const t = toStructured(tailoredContent);
  const asked = extractSkills(jobText);

  // Every skill of the user's, those the posting names first.
  const names = (s: string) => [...extractSkills(s)].some((x) => asked.has(x));
  const all = [...t.skills.filter((s) => own.skills.some((o) => same(o, s))), ...own.skills.filter((s) => !t.skills.some((x) => same(x, s)))];
  t.skills = [...all.filter(names), ...all.filter((s) => !names(s))];

  t.experience = t.experience.map((e) => {
    const mine = own.experience.find((o) => same(o.company, e.company) && same(o.title, e.title) && o.start === e.start) ?? own.experience.find((o) => same(o.company, e.company) && same(o.title, e.title));
    return mine ? { ...e, bullets: keepBullets(mine.bullets, e.bullets, asked) } : e;
  });
  // A job left out would be a gap in the history. Each goes back to where the user has it.
  for (const [i, o] of own.experience.entries()) {
    if (!t.experience.some((e) => same(e.company, o.company) && same(e.title, o.title))) t.experience.splice(Math.min(i, t.experience.length), 0, o);
  }
  t.projects = t.projects.map((p) => {
    const mine = own.projects.find((o) => same(o.name, p.name));
    return mine ? { ...p, bullets: keepBullets(mine.bullets, p.bullets, asked) } : p;
  });
  for (const o of own.projects) {
    if (!t.projects.some((p) => same(p.name, o.name)) && names([o.name, o.description, ...o.bullets].join('\n'))) t.projects.push(o);
  }
  if (!t.education.length) t.education = own.education;
  if (!t.certifications.length) t.certifications = own.certifications;
  return fromStructured(t, tailoredContent);
}

/** For the application's timeline. Empty when the posting names no skill we know. */
export function describeSkills(s: SkillsAsked): string {
  if (!s.asked.length) return '';
  const missing = s.missing.length ? ` Not on your resume: ${s.missing.slice(0, 8).join(', ')}.` : '';
  return `Your resume names ${s.named.length} of the ${s.asked.length} skills this job asks for.${missing}`;
}
