/**
 * Suggestions for the user's own LinkedIn profile, from their resume and the jobs they matched. Plain rules, no AI and
 * no LinkedIn access: the user pastes their current text if they want it compared, and makes every change themselves.
 * Drafts use only what the resume says.
 */
import { asJsonObject } from '../matching/matching.logic';
import { rolesFromResume } from './auto-setup';

/** LinkedIn's own limits, in characters. */
export const HEADLINE_MAX = 220;
export const ABOUT_MAX = 2600;
/** What LinkedIn shows of About before "see more", roughly. */
const ABOUT_PREVIEW = 300;

export interface LinkedInText { headline?: string; about?: string; skills?: string }
export interface SkillDemand { skill: string; jobs: number }
export interface LinkedInTip { area: 'headline' | 'about' | 'skills' | 'experience'; text: string }
export interface LinkedInSuggestions {
  hasResume: boolean;
  jobsCompared: number;
  headline: string;
  about: string;
  /** Skills on the resume, the most asked for first; without those already in the pasted text. */
  skills: SkillDemand[];
  tips: LinkedInTip[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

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

export function linkedInSuggestions(contentJson: unknown, jobTexts: string[], now: LinkedInText = {}, years: number | null = null): LinkedInSuggestions {
  const c = asJsonObject(contentJson);
  const current = { headline: str(now.headline), about: str(now.about), skills: str(now.skills) };
  if (!c) return { hasResume: false, jobsCompared: 0, headline: '', about: '', skills: [], tips: [] };

  const seen = new Set<string>();
  const ranked: SkillDemand[] = list(c.skills)
    .map(str)
    .filter((s) => s && s.length <= 40 && !seen.has(s.toLowerCase()) && !!seen.add(s.toLowerCase()))
    .map((skill) => ({ skill, jobs: jobTexts.filter((t) => mentions(t, skill)).length }))
    .sort((a, b) => b.jobs - a.jobs);
  const top = ranked.slice(0, 4).map((s) => s.skill);
  const role = rolesFromResume(c)[0] ?? '';

  const headline = fit([role, top.join(', '), years && years > 1 ? `${years} years’ experience` : ''].filter(Boolean), ' | ', HEADLINE_MAX);

  const jobs = list(c.experience);
  const bullets = jobs.flatMap((j) => list(j?.bullets).map(str)).filter(Boolean);
  const measured = bullets.filter((b) => /\d/.test(b));
  const proof = measured.slice(0, 3).map((b) => `• ${b}`);
  const about = fit([str(c.summary), proof.length ? `Some of my work:\n${proof.join('\n')}` : '', top.length ? `I work with ${ranked.slice(0, 10).map((s) => s.skill).join(', ')}.` : ''].filter(Boolean), '\n\n', ABOUT_MAX);

  const tips: LinkedInTip[] = [];
  const tip = (area: LinkedInTip['area'], text: string) => void tips.push({ area, text });
  if (current.headline) {
    if (current.headline.length > HEADLINE_MAX) tip('headline', `It’s ${current.headline.length} characters. LinkedIn allows ${HEADLINE_MAX}.`);
    if (role && !mentions(current.headline, role)) tip('headline', `It doesn’t say “${role}”, the title on your resume. Recruiters search by title.`);
    if (top.length && !top.some((s) => mentions(current.headline, s))) tip('headline', `It names none of your main skills: ${top.join(', ')}.`);
  }
  if (current.about) {
    if (current.about.length > ABOUT_MAX) tip('about', `It’s ${current.about.length} characters. LinkedIn allows ${ABOUT_MAX}.`);
    if (current.about.length < ABOUT_PREVIEW) tip('about', 'It’s short. Add what you do, one or two results with numbers, and what you want next.');
    if (!/\d/.test(current.about)) tip('about', 'It has no numbers. One measured result says more than an adjective.');
  }
  const pasted = `${current.headline}\n${current.about}\n${current.skills}`;
  const skills = pasted.trim() ? ranked.filter((s) => !mentions(pasted, s.skill)) : ranked;
  if (bullets.length >= 3 && measured.length < bullets.length / 2) {
    tip('experience', `Only ${measured.length} of the ${bullets.length} points on your resume have a number. Add how many, how much or how fast where you know it.`);
  }
  const bare = jobs.filter((j) => !list(j?.bullets).length && str(j?.company)).map((j) => str(j.company));
  if (bare.length) tip('experience', `Describe what you did at ${bare.slice(0, 3).join(', ')}. Your resume lists no details there.`);

  return { hasResume: true, jobsCompared: jobTexts.length, headline, about, skills: skills.slice(0, 20), tips };
}
