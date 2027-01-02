import { describe, expect, it } from 'vitest';
import { buildRulesProfile, extractSkills, roleFit, scoreByRules, yearsOfExperience } from './rules-match';

const NOW = new Date('2026-12-24T00:00:00Z');
const resume = {
  skills: ['Python', 'Node.js', 'Postgres', 'Redis', 'Docker', 'AWS', 'Go'],
  experience: [
    { role: 'Software Engineer', company: 'Example Payments', startDate: 'Jan 2023', endDate: 'Present', bullets: ['Built APIs'] },
    { role: 'Associate Engineer', company: 'Sample Logistics', startDate: 'Jul 2021', endDate: 'Dec 2022', bullets: [] },
  ],
};
const profile = buildRulesProfile(resume, null, ['Backend Engineer'], NOW);

describe('extractSkills', () => {
  it('reads one skill from its different spellings', () => {
    for (const t of ['Node.js', 'NodeJS']) expect([...extractSkills(`We use ${t}.`)]).toEqual(['nodejs']);
    expect(extractSkills('Postgres and K8s')).toEqual(new Set(['postgresql', 'kubernetes']));
    expect(extractSkills('C++ or C#')).toEqual(new Set(['c++', 'c#']));
  });
  it('does not read ordinary English as a skill', () => {
    const text = 'You will go to market with the rest of the team, excel at your job, express ideas, and act swiftly. Spring 2027 start. Javanese speakers welcome.';
    expect([...extractSkills(text)]).toEqual([]);
  });
  it('reads those words as skills when written as the technology', () => {
    expect(extractSkills('REST APIs in Go, Spring Boot and Express')).toEqual(new Set(['rest', 'go', 'spring', 'express']));
  });
});

describe('roleFit and yearsOfExperience', () => {
  it('treats SDE, developer and back-end as the same words the user typed', () => {
    expect(roleFit('Senior Back-End Developer', ['Backend Engineer'])).toBe(1);
    expect(roleFit('SDE II', ['Software Engineer'])).toBe(1);
    expect(roleFit('Forward Deployed Engineer', ['Forward Deploy Engineer'])).toBe(1);
    expect(roleFit('Account Executive', ['Backend Engineer'])).toBe(0);
  });
  it('knows other names for the same work', () => {
    const wanted = ['Software engineer', 'Ai engineer', 'Backend Engineer'];
    for (const t of ['Member of Technical Staff', 'MTS 2', 'Senior Engineer', 'Staff Engineer, Payments', 'Engineer II', 'Java Developer', '.NET Developer', 'C++ Engineer', 'Platform Engineer', 'Web Developer', 'Tech Lead', 'Machine Learning Engineer', 'GenAI Developer', 'Software Development Lead']) {
      expect([t, roleFit(t, wanted)]).toEqual([t, 1]);
    }
    for (const t of ['Sales Engineer', 'Mechanical Engineer', 'Senior Civil Engineer', 'Lead Recruiter', 'Product Manager', 'Platform Product Manager', 'Engineering Manager', 'JavaScript Trainer', 'Staff Accountant', 'DevOps Engineer', 'QA Engineer', 'Staff Engineer - Mechanical Design']) {
      expect([t, roleFit(t, wanted)]).not.toEqual([t, 1]);
    }
    expect(roleFit('Java Developer', ['Data Engineer'])).toBeLessThan(1);
  });
  it('counts overlapping jobs once and gives null without dates', () => {
    expect(yearsOfExperience({ experience: [{ startDate: '2020', endDate: '2022' }, { startDate: '2021', endDate: '2023' }] }, NOW)).toBe(3);
    expect(yearsOfExperience({ experience: [{ startDate: '', endDate: '' }] }, NOW)).toBeNull();
    expect(yearsOfExperience(null, NOW)).toBeNull();
  });
});

describe('scoreByRules', () => {
  const good = { title: 'Backend Engineer', description: 'Python, PostgreSQL, Redis, AWS and Kafka. 3+ years of experience.' };
  it('ranks a fitting job above an unrelated one and names real overlaps and gaps', () => {
    const a = scoreByRules(good, profile)!;
    expect(a.score).toBeGreaterThanOrEqual(75);
    expect(a.reason).toBe('Matches 4 of 5 skills it names: Python, PostgreSQL, Redis, AWS. Not on your resume: Kafka.');
    const b = scoreByRules({ title: 'iOS Developer', description: 'Swift, Kotlin and Flutter.' }, profile)!;
    expect(b.score).toBeLessThan(40);
    expect(b.reason).toContain('None of the skills');
  });
  it('lowers the score and says why when the job asks for more years', () => {
    const r = scoreByRules({ ...good, description: 'Python, PostgreSQL, Redis, AWS and Kafka. 10+ years of experience.' }, profile)!;
    expect(r.score).toBeLessThan(scoreByRules(good, profile)!.score - 25);
    expect(r.reason).toContain('Asks for 10+ years');
  });
  it('gives no score when there is nothing to compare', () => {
    expect(scoreByRules({ title: 'Account Executive', description: 'Sell things.' }, profile)).toBeNull();
  });
  it('never reaches 100 and never goes below 0', () => {
    const all = scoreByRules({ title: 'Backend Engineer', description: 'Python Node.js Postgres Redis Docker AWS Go, ' }, profile)!;
    expect(all.score).toBeLessThanOrEqual(95);
    expect(scoreByRules({ title: 'Marketing Intern', description: 'Figma. 20+ years of experience.' }, profile)!.score).toBe(0);
  });
  it('ranks staff and management titles below the same job at the level asked for', () => {
    const base = scoreByRules(good, { ...profile, years: 6 })!;
    const staff = scoreByRules({ ...good, title: 'Staff Backend Engineer' }, { ...profile, years: 6 })!;
    const manager = scoreByRules({ ...good, title: 'Backend Engineering Manager' }, { ...profile, years: 12 })!;
    expect(staff.score).toBeLessThan(base.score - 10);
    expect(staff.reason).toContain('more senior than your resume');
    expect(scoreByRules({ ...good, title: 'Staff Backend Engineer' }, { ...profile, years: 9 })!.score).toBeGreaterThan(staff.score);
    expect(manager.reason).toContain('management role');
  });
});
