import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allSkills, onStep, profileText, profileUrl, skillNames } from './own-profile';

/** The text of a member's own page in December 2026, with a made-up member. */
const TOP = `Asha Rao\n\nShe/Her\n\nBackend Engineer @ Acme | Java\n\nPune, India\n\nSuggested for you\n\nPrivate to you\n\nStart Premium\n\nDashboard\n\n12 profile views\nShow all\nAbout\n\nI build payment systems in Java.\n\nSix years.\n… more\n\nActivity\n\nSomeone Else\n\nTen Rust tips\n\nProfile language\n\nEnglish\n\nAbout\n\nAccessibility`;

beforeEach(() => (document.body.innerHTML = ''));

describe('the user’s own profile page', () => {
  it('keeps the headline and About, and not posts, suggestions or the footer', () => {
    expect(profileText(TOP, 'top')).toBe('Asha Rao\nShe/Her\nBackend Engineer @ Acme | Java\nPune, India\nI build payment systems in Java.\nSix years.');
    expect(profileText('Asha Rao\nBackend Engineer\nActivity\nA post\nProfile language\nAbout\nCareers', 'top')).toBe('Asha Rao\nBackend Engineer');
  });
  it('keeps the whole list on the other pages', () => {
    expect(profileText('Experience\n\nEngineer\n\nAcme · Full-time\n\nFeb 2024 - Present · 2 yrs\n\nWho your viewers also viewed\n\nX', 'experience')).toBe('Experience\nEngineer\nAcme · Full-time\nFeb 2024 - Present · 2 yrs');
  });
  it('knows which page it is on', () => {
    expect(onStep('https://www.linkedin.com/in/asha-rao/', 'top')).toBe(true);
    expect(onStep('https://www.linkedin.com/in/asha-rao/details/skills/', 'top')).toBe(false);
    expect(onStep(profileUrl('skills'), 'skills')).toBe(true);
    expect(onStep('https://www.linkedin.com/feed/', 'top')).toBe(false);
  });
  it('scrolls until no more skills come, and lists each once', async () => {
    const add = (n: string) => document.querySelector('main')!.insertAdjacentHTML('beforeend', `<div componentkey="com.linkedin.sdui.profile.skill(A, 1)"><div componentkey="com.linkedin.sdui.profile.skill(A, 1)"><p>${n}</p><p>Engineer at Acme</p></div></div>`);
    document.body.innerHTML = '<main></main>';
    add('Java');
    expect(skillNames(document)).toEqual(['Java']);
    const more = ['Kafka', 'Go (Programming Language)'];
    const sleep = async () => {
      const next = more.shift();
      if (next) add(next);
    };
    expect(await allSkills(document, sleep)).toEqual({ skills: ['Java', 'Kafka', 'Go (Programming Language)'], partial: false });
    for (let i = 0; i < 8; i++) add(`Skill ${i}`);
    expect((await allSkills(document, sleep)).partial).toBe(false);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect((await allSkills(document, sleep)).partial).toBe(true);
    hidden.mockRestore();
  });
  it('leaves out LinkedIn’s own note about the number of skills', () => {
    document.body.innerHTML = '<main><div componentkey="com.linkedin.sdui.profile.skill(A)-maxSkillsCallout"><p>You’ve added the maximum number of skills</p></div><div componentkey="com.linkedin.sdui.profile.skill(A, 1)"><p>Java</p></div></main>';
    expect(skillNames(document)).toEqual(['Java']);
  });
});
