import { asJsonObject } from '../matching/matching.logic';

export interface EducationFact { school: string; degree: string; field: string; start: string; end: string }
export interface ResumeFacts {
  /** The highest qualification on the resume, or null when it lists none. */
  education: EducationFact | null;
  /** The job listed first: the current one, or the last one held. */
  latestJob: { company: string; title: string } | null;
  /** Every course on the resume has an end date in the past. Unset when one has none. */
  studiesEnded?: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/** The levels application forms offer, best first. */
const LEVELS: [string, RegExp][] = [
  ['Doctor of Philosophy (Ph.D.)', /\bph\.? ?d\b|\bdoctor of philosophy\b|\bdoctorate\b/i],
  ['Master of Business Administration (M.B.A.)', /\bm\.? ?b\.? ?a\b|\bmaster of business admin\w*/i],
  ["Master's Degree", /\bmaster(?:s|['’]s)?\b|\bm\.? ?(?:tech|sc|eng|e|s|a|com|phil|c\.? ?a)\b\.?|\bpost ?graduat\w+/i],
  ["Bachelor's Degree", /\bbachelor(?:s|['’]s)?\b|\bb\.? ?(?:tech|sc|eng|e|s|a|com|arch|des|c\.? ?a|b\.? ?a)\b\.?|\bundergraduate degree\b/i],
  ["Associate's Degree", /\bassociate(?:s|['’]s)?(?: degree| of)\b/i],
  ['High School', /\bhigh school\b|\bhigher secondary\b|\bsenior secondary\b|\bintermediate\b|\bh\.? ?s\.? ?c\b|\bclass (?:xii|x|12|10)\b|\b1[02]th\b/i],
];

/** "B.Tech in CSE" -> "Bachelor's Degree". Null when the level is not clear (a diploma, for one). */
export function degreeLevel(degree: string): string | null {
  return LEVELS.find(([, re]) => re.test(degree))?.[0] ?? null;
}

const rank = (degree: string) => {
  const i = LEVELS.findIndex(([, re]) => re.test(degree));
  return i < 0 ? LEVELS.length - 1.5 : i; // an unnamed level sits above school and below a degree
};

export function yearOf(date: string): string | null {
  return /\b(19|20)\d{2}\b/.exec(date)?.[0] ?? null;
}

/** The skills list of a resume, whichever way it is stored. A name in it is a technology, not an employer. */
export function resumeSkills(contentJson: unknown): string[] {
  const names = (v: unknown): string[] =>
    typeof v === 'string' ? v.split(/[,;|]/) : Array.isArray(v) ? v.flatMap(names) : v && typeof v === 'object' ? Object.values(v).flatMap(names) : [];
  return names(asJsonObject(contentJson)?.skills).map((s) => s.trim()).filter(Boolean);
}

export function resumeFacts(contentJson: unknown, now = new Date()): ResumeFacts {
  const c = asJsonObject(contentJson);
  const education = list(c?.education)
    .map((e) => ({
      school: str(e.institution) || str(e.school),
      degree: str(e.degree),
      field: str(e.field) || str(e.major),
      start: str(e.startDate) || str(e.start),
      end: str(e.endDate) || str(e.end),
    }))
    .filter((e) => e.school || e.degree)
    .sort((a, b) => rank(a.degree) - rank(b.degree));
  const job = list(c?.experience)[0];
  const latestJob = job ? { company: str(job.company), title: str(job.role) || str(job.title) } : null;
  const ends = education.map((e) => Number(yearOf(e.end) ?? Infinity));
  const studiesEnded = ends.length > 0 && ends.every((y) => y < now.getFullYear());
  return { education: education[0] ?? null, latestJob, ...(studiesEnded ? { studiesEnded } : {}) };
}
