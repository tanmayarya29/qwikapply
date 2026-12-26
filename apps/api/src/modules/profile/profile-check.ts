/**
 * Checks the user's own profile on a job site against their resume and the jobs they matched, and drafts text for it.
 * Plain rules, no AI, and no access to any site: the user pastes the page or uploads its PDF, and makes every change
 * themselves. Drafts and fixes use only what the resume says.
 */
import { companyKeys } from '../linkedin-connections/company-names';
import { asJsonObject } from '../matching/matching.logic';
import { rolesFromResume } from './auto-setup';

export const PROFILE_SITES = ['linkedin', 'instahyre', 'naukri', 'foundit'] as const;
export type ProfileSite = (typeof PROFILE_SITES)[number];

/** Limits the sites publish, in characters. null: we found none stated. */
export const LIMITS: Record<ProfileSite, { headline: number | null; about: number | null }> = {
  linkedin: { headline: 220, about: 2600 },
  instahyre: { headline: null, about: null },
  naukri: { headline: 250, about: null },
  foundit: { headline: null, about: null },
};
/** Used where a site states no limit, to keep the text readable. */
const USUAL = { headline: 220, about: 1000 };
/** Shorter than this is a stray line, not a profile. */
export const MIN_PROFILE_TEXT = 80;

export interface SkillDemand { skill: string; jobs: number }
export interface ProfileFinding {
  ok: boolean;
  /** What the check is about, in a few words. */
  title: string;
  /** What to do about it, or what was found. */
  detail: string;
}
export interface ProfileCheckResult {
  hasResume: boolean;
  jobsCompared: number;
  headline: string;
  headlineLimit: number | null;
  about: string;
  aboutLimit: number | null;
  /** Skills on the resume, the most asked for first; without those the profile already has. */
  skills: SkillDemand[];
  /** Out of 100. null until a profile is given. */
  score: number | null;
  /** What to fix first, by how much it counts, then what is fine. */
  findings: ProfileFinding[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const some = (items: string[], max = 5) => `${items.slice(0, max).join(', ')}${items.length > max ? ` and ${items.length - max} more` : ''}`;

/** "Go" is found in "Go, Rust" but not in "Google"; "C" not in "C++". */
export function mentions(text: string, skill: string): boolean {
  const s = skill.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!s) return false;
  // A one or two letter name is a common word in small letters ("go", "r"), so its capitals must match.
  return new RegExp(`(?<![\\p{L}\\p{N}+#.])${s}(?![\\p{L}\\p{N}+#])`, skill.trim().length <= 2 ? 'u' : 'iu').test(text);
}

function fit(parts: string[], sep: string, max: number): string {
  const out: string[] = [];
  for (const p of parts) if ([...out, p].join(sep).length <= max) out.push(p);
  return out.join(sep);
}

/** A result, not just any number: "40%", "3x", "2 million users", "₹5 crore". */
const RESULT = /\d[\d,.]*\s?(?:%|x\b|k\b|m\b|\+|ms\b|(?:percent|million|billion|lakhs?|crores?|users|customers|clients|requests|servers|services|engineers|people|hours|minutes|seconds)\b)|[$₹€£]\s?\d/giu;
const NOTICE = /notice period|serving notice|immediate(?:ly)? (?:join|available)|available (?:to join|immediately)|days or less|join(?:ing)? in \d+/i;
const YEARS = /(\d{1,2}(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/giu;

/** someSkills: the text has only some of the profile's skills, so nothing is said about which are missing. */
export function checkProfile(site: ProfileSite, contentJson: unknown, jobTexts: string[], profileText = '', years: number | null = null, someSkills = false): ProfileCheckResult {
  const { headline: headlineLimit, about: aboutLimit } = LIMITS[site];
  const c = asJsonObject(contentJson);
  if (!c) return { hasResume: false, jobsCompared: 0, headline: '', headlineLimit, about: '', aboutLimit, skills: [], score: null, findings: [] };

  const seen = new Set<string>();
  const ranked: SkillDemand[] = list(c.skills)
    .map(str)
    .filter((s) => s && s.length <= 40 && !seen.has(s.toLowerCase()) && !!seen.add(s.toLowerCase()))
    .map((skill) => ({ skill, jobs: jobTexts.filter((t) => mentions(t, skill)).length }))
    .sort((a, b) => b.jobs - a.jobs);
  const top = ranked.slice(0, 4).map((s) => s.skill);
  const role = rolesFromResume(c)[0] ?? '';
  const headline = fit([role, top.join(', '), years && years > 1 ? `${years} years’ experience` : ''].filter(Boolean), ' | ', headlineLimit ?? USUAL.headline);

  const jobs = list(c.experience);
  const measured = jobs.flatMap((j) => list(j?.bullets).map(str)).filter((b) => /\d/.test(b));
  const proof = measured.slice(0, 3).map((b) => `• ${b}`);
  const about = fit(
    [str(c.summary), proof.length ? `Some of my work:\n${proof.join('\n')}` : '', top.length ? `I work with ${ranked.slice(0, 10).map((s) => s.skill).join(', ')}.` : ''].filter(Boolean),
    '\n\n',
    aboutLimit ?? USUAL.about,
  );
  const base = { hasResume: true, jobsCompared: jobTexts.length, headline, headlineLimit, about, aboutLimit };

  const text = profileText.normalize('NFKC').trim();
  if (!text) return { ...base, skills: ranked.slice(0, 20), score: null, findings: [] };

  const checks: (ProfileFinding & { weight: number; part: number })[] = [];
  /** part: how much of the check is met, 0 to 1. A check the resume says nothing about is left out. */
  const check = (weight: number, part: number, title: string, good: string, fix: string) => void checks.push({ weight, part, ok: part === 1, title, detail: part === 1 ? good : fix });

  if (role) check(25, mentions(text, role) ? 1 : 0, 'Your job title', `It says “${role}”.`, `It doesn’t say “${role}”, the title on your resume. Recruiters search by title, so put it in your headline.`);

  // Where no job names a skill yet, the order on the resume is the best guide.
  const wanted = ranked.some((s) => s.jobs) ? ranked.filter((s) => s.jobs) : ranked;
  const main = wanted.slice(0, 15);
  const missing = main.filter((s) => !mentions(text, s.skill)).map((s) => s.skill);
  if (main.length && !someSkills) check(30, (main.length - missing.length) / main.length, 'Skills employers ask for', 'Every main skill on your resume is there.', `Add ${some(missing, 15)}. ${missing.length === 1 ? 'It is' : 'They are'} on your resume.`);

  const employers = [...new Set(jobs.map((j) => str(j?.company)).filter(Boolean))];
  const absent = employers.filter((e) => !mentions(text, e) && !mentions(text, companyKeys(e)?.core ?? e));
  if (employers.length) check(15, (employers.length - absent.length) / employers.length, 'Work history', 'Every employer on your resume is there.', `Add your time at ${some(absent)}, or paste the part of the page that shows it.`);

  if (measured.length) check(15, (text.match(RESULT) ?? []).length >= Math.min(2, measured.length) ? 1 : 0, 'Results with numbers', 'It gives results with numbers.', `Add a result with a number, such as this one from your resume: “${measured[0]}”`);

  if (site !== 'linkedin') {
    check(5, NOTICE.test(text) ? 1 : 0, 'Notice period', 'It’s there.', 'We didn’t find it. Fill it in, because recruiters filter by it.');
    if (years != null) {
      const stated = [...text.matchAll(YEARS)].map((m) => Number(m[1]));
      check(5, stated.some((y) => Math.abs(y - years) <= 1) ? 1 : 0, 'Years of experience', `It matches your ${years} years.`, `We didn’t find about ${years} years, which is what you told us. Update your total experience.`);
    }
  }

  const schools = list(c.education).map((e) => [str(e?.institution) || str(e?.school), str(e?.degree)].filter(Boolean)).filter((e) => e.length);
  if (schools.length) check(5, schools.some((e) => e.some((name) => mentions(text, name))) ? 1 : 0, 'Education', 'It’s there.', `Add ${schools[0].join(', ')}.`);

  const total = checks.reduce((n, k) => n + k.weight, 0);
  const lost = (k: { weight: number; part: number }) => k.weight * (1 - k.part);
  return {
    ...base,
    skills: someSkills ? [] : ranked.filter((s) => !mentions(text, s.skill)).slice(0, 20),
    score: total ? Math.floor((100 * checks.reduce((n, k) => n + k.weight * k.part, 0)) / total) : null,
    findings: checks.sort((a, b) => lost(b) - lost(a)).map(({ ok, title, detail }) => ({ ok, title, detail })),
  };
}
