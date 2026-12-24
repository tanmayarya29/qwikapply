import { describe, expect, it } from 'vitest';
import { HEADLINE_MAX, linkedInSuggestions, mentions } from './linkedin-suggestions';

const resume = {
  summary: 'Backend engineer who likes simple systems.',
  skills: ['PHP', 'Go', 'PostgreSQL', 'go'],
  experience: [
    { company: 'Acme', role: 'Backend Engineer II', bullets: ['Cut query time by 40%', 'Led hiring', 'Wrote docs', 'Mentored juniors'] },
    { company: 'Initech', role: 'Developer', bullets: [] },
  ],
};
const jobs = ['We use Go and PostgreSQL', 'Go services', 'Work at Google, go fast'];

describe('linkedInSuggestions', () => {
  it('drafts from the resume only, with the most asked-for skills first', () => {
    const r = linkedInSuggestions(resume, jobs, {}, 5);
    expect(r.skills).toEqual([{ skill: 'Go', jobs: 2 }, { skill: 'PostgreSQL', jobs: 1 }, { skill: 'PHP', jobs: 0 }]);
    expect(r.headline).toBe('Backend Engineer | Go, PostgreSQL, PHP | 5 years’ experience');
    expect(r.about).toBe('Backend engineer who likes simple systems.\n\nSome of my work:\n• Cut query time by 40%\n\nI work with Go, PostgreSQL, PHP.');
    expect(r.tips.map((t) => t.area)).toEqual(['experience', 'experience']);
  });
  it('compares pasted text: only missing skills, and what to fix', () => {
    const r = linkedInSuggestions(resume, jobs, { headline: 'Looking for work', about: 'I write PHP.', skills: 'PostgreSQL' });
    expect(r.skills.map((s) => s.skill)).toEqual(['Go']);
    expect(r.tips.filter((t) => t.area === 'headline')).toHaveLength(2);
    expect(r.tips.filter((t) => t.area === 'about')).toHaveLength(2);
    expect(linkedInSuggestions(resume, jobs, { headline: 'x'.repeat(HEADLINE_MAX + 1) }).tips[0].text).toContain('221 characters');
  });
  it('says when there is no resume', () => {
    expect(linkedInSuggestions(null, jobs)).toMatchObject({ hasResume: false, headline: '', skills: [] });
    expect(linkedInSuggestions({}, [])).toMatchObject({ hasResume: true, headline: '', about: '', tips: [] });
  });
  it('matches whole skill names', () => {
    expect([mentions('Google', 'Go'), mentions('C++ dev', 'C'), mentions('C++ dev', 'C++'), mentions('node.js', 'Node.js')]).toEqual([false, false, true, true]);
  });
});
