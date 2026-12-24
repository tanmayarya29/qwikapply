import type { ParsedResumeText } from './resume-text-parser';
import type { ResumeLink } from './resume-file-text';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const flat = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * What an AI read, checked against the resume itself. A contact detail is kept only when it is written in the resume or
 * its links; otherwise, and wherever the AI left a gap, the value found by plain rules is used.
 */
export function mergeAiResult(ai: unknown, rules: ParsedResumeText, rawText: string, links: ResumeLink[]): Obj {
  const got = isObj(ai) ? ai : {};
  const info = isObj(got.personalInfo) ? got.personalInfo : {};
  const source = flat(`${rawText} ${links.map((l) => l.url).join(' ')}`);
  const written = (v: string) => {
    // Word by word, so a name set on two lines or a reordered place still counts.
    const words = v.split(/[\s,/]+/).map(flat).filter(Boolean);
    return words.length > 0 && words.every((w) => /^https?$/.test(w) || source.includes(w));
  };
  const personalInfo: Obj = {};
  for (const [key, fallback] of Object.entries(rules.personalInfo)) {
    const value = str(info[key]);
    personalInfo[key] = value && written(value) ? value : fallback;
  }
  // The full address behind a link beats the word it sits on ("LinkedIn").
  for (const [key, host] of [['linkedin', 'linkedin.com/'], ['github', 'github.com/']] as const) {
    if (!str(personalInfo[key]).toLowerCase().includes(host)) personalInfo[key] = rules.personalInfo[key];
  }
  if (!/\w\.\w/.test(str(personalInfo.website))) personalInfo.website = rules.personalInfo.website;

  const pick = (key: 'experience' | 'education' | 'skills' | 'projects' | 'certifications') => (list(got[key]).length ? list(got[key]) : rules[key]);
  return {
    personalInfo,
    summary: str(got.summary) || rules.summary,
    experience: pick('experience'),
    education: pick('education'),
    skills: pick('skills'),
    projects: pick('projects'),
    certifications: pick('certifications'),
  };
}

/** Keeps what the user wrote in the editor; a new reading only fills what is still empty. */
export function keepEdits(edited: Obj, read: Obj): Obj {
  const out: Obj = { ...read, ...edited };
  for (const [k, v] of Object.entries(read)) {
    const mine = edited[k];
    if (k.startsWith('_')) out[k] = v;
    else if (isObj(v) && isObj(mine)) out[k] = { ...v, ...Object.fromEntries(Object.entries(mine).filter(([, x]) => str(x))) };
    else if (Array.isArray(v) ? !list(mine).length : !str(mine)) out[k] = v;
  }
  return out;
}
