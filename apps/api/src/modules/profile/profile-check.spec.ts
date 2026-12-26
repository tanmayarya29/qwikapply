import { describe, expect, it } from 'vitest';
import { checkProfile, mentions } from './profile-check';

const resume = {
  summary: 'Backend engineer who likes simple systems.',
  skills: ['PHP', 'Go', 'PostgreSQL', 'go'],
  experience: [
    { company: 'Acme India Pvt Ltd', role: 'Backend Engineer II', bullets: ['Cut query time by 40%', 'Led hiring'] },
    { company: 'Initech', role: 'Developer', bullets: [] },
  ],
  education: [{ institution: 'Example College', degree: 'B.Tech' }],
};
const jobs = ['We use Go and PostgreSQL', 'Go services', 'Work at Google, go fast'];
const GOOD = 'Asha Rao. Backend Engineer at Acme since 2022. Before that Initech. Skills: Go, PostgreSQL, PHP. Cut query time by 40%. Total experience 5 Years 2 Months. Notice period 30 days. Example College.';

describe('checkProfile', () => {
  it('says nothing about missing skills when only some were read', () => {
    const r = checkProfile('linkedin', resume, jobs, 'Asha Rao. Developer at Initech.', 5, true);
    expect(r.skills).toEqual([]);
    expect(r.findings.map((f) => f.title)).not.toContain('Skills employers ask for');
  });
  it('drafts from the resume only, with the most asked-for skills first', () => {
    const r = checkProfile('linkedin', resume, jobs, '', 5);
    expect(r.skills).toEqual([{ skill: 'Go', jobs: 2 }, { skill: 'PostgreSQL', jobs: 1 }, { skill: 'PHP', jobs: 0 }]);
    expect(r.headline).toBe('Backend Engineer | Go, PostgreSQL, PHP | 5 years’ experience');
    expect(r.about).toBe('Backend engineer who likes simple systems.\n\nSome of my work:\n• Cut query time by 40%\n\nI work with Go, PostgreSQL, PHP.');
    expect(r).toMatchObject({ score: null, findings: [], headlineLimit: 220, aboutLimit: 2600 });
  });
  it('gives a full profile 100', () => {
    const r = checkProfile('naukri', resume, jobs, GOOD, 5);
    expect(r.findings.filter((f) => !f.ok)).toEqual([]);
    expect(r).toMatchObject({ score: 100, skills: [], headlineLimit: 250, aboutLimit: null });
  });
  it('puts what counts most first, and names the fix from the resume', () => {
    const r = checkProfile('foundit', resume, jobs, 'Asha Rao. Developer at Initech. Skills: PostgreSQL. 2 years of experience. Looking for my next role in Pune.', 5);
    expect(r.findings.filter((f) => !f.ok).map((f) => f.title)).toEqual(['Your job title', 'Skills employers ask for', 'Results with numbers', 'Work history', 'Notice period', 'Years of experience', 'Education']);
    expect(r.findings[1].detail).toBe('Add Go. It is on your resume.');
    expect(r.findings[2].detail).toContain('Cut query time by 40%');
    expect(r.findings[3].detail).toContain('Acme India Pvt Ltd');
    expect(r.score).toBe(22);
  });
  it('asks LinkedIn profiles for no notice period, and checks only what the resume has', () => {
    expect(checkProfile('linkedin', resume, jobs, GOOD, 5).findings.map((f) => f.title)).not.toContain('Notice period');
    expect(checkProfile('linkedin', {}, [], GOOD)).toMatchObject({ hasResume: true, score: null, findings: [] });
    expect(checkProfile('linkedin', null, jobs, GOOD)).toMatchObject({ hasResume: false, score: null });
  });
  it('matches whole skill names', () => {
    expect([mentions('Google', 'Go'), mentions('C++ dev', 'C'), mentions('C++ dev', 'C++'), mentions('node.js', 'Node.js')]).toEqual([false, false, true, true]);
  });
});
