/** What the user's profile on a job site says that their resume does not. Suggestions only: the user decides on each. */
import { companyKeys } from '../linkedin-connections/company-names';
import { mentions, type SkillDemand } from './profile-check';

export interface ProfileJob { title: string; company: string; dates: string }
export interface MissingFacts { skills: SkillDemand[]; jobs: ProfileJob[] }

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
const DATES = new RegExp(`^(?:${MONTH} )?\\d{4} ?[-–] ?(?:Present|(?:${MONTH} )?\\d{4})\\b`, 'i');
const KIND = /\s·\s(?:Full-time|Part-time|Self-employed|Freelance|Contract|Internship|Apprenticeship|Seasonal|Trainee)\b.*$/i;
const PLACE = /\s·\s(?:On-site|Hybrid|Remote)\b/i;

/** Jobs as LinkedIn lists them: title, "Company · Full-time", then the dates. Several jobs at one company sit under its name. */
export function profileJobs(text: string): ProfileJob[] {
  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const jobs: ProfileJob[] = [];
  lines.forEach((line, i) => {
    if (!DATES.test(line) || i < 2 || !KIND.test(lines[i - 1]) || PLACE.test(lines[i - 1])) return;
    const company = lines[i - 1].replace(KIND, '').trim();
    if (company) jobs.push({ title: lines[i - 2], company, dates: line.split(' · ')[0] });
  });
  return jobs;
}

/** "Google Cloud Platform (GCP)" is on a resume that says either name. */
const names = (skill: string) => {
  const m = /^(.+?)\s*\(([^)]+)\)$/.exec(skill);
  return m ? [skill, m[1], m[2]] : [skill];
};

export function missingFromResume(contentJson: unknown, text: string, skills: string[], jobTexts: string[]): MissingFacts {
  const resume = textOf(contentJson);
  if (!resume) return { skills: [], jobs: [] };
  return {
    skills: skills
      .filter((s) => s.length <= 80 && !names(s).some((n) => mentions(resume, n)))
      .map((skill) => ({ skill, jobs: jobTexts.filter((t) => names(skill).some((n) => mentions(t, n))).length }))
      .sort((a, b) => b.jobs - a.jobs)
      .slice(0, 40),
    jobs: profileJobs(text).filter((j) => !mentions(resume, j.company) && !mentions(resume, companyKeys(j.company)?.core ?? j.company)),
  };
}

/** Every word in the resume, whichever field it sits in. */
function textOf(v: unknown): string {
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.map(textOf).join('\n');
  return v && typeof v === 'object' ? Object.values(v).map(textOf).join('\n') : '';
}
