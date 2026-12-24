import { describe, expect, it } from 'vitest';
import { resolveAnswer } from './answer-resolver';
import { currencyFor, isTimeZone, rolesFromResume } from './auto-setup';
import { degreeLevel, resumeFacts } from './resume-facts';

const content = {
  education: [
    { institution: 'Riverside Public School', degree: 'Class XII', endDate: '2015' },
    { institution: 'Sample Institute of Technology', degree: 'B.Tech', field: 'Computer Science', startDate: 'Aug 2015', endDate: 'May 2019' },
  ],
  experience: [
    { company: 'Acme Corp', role: 'Senior Software Engineer II (Contract)' },
    { company: 'Initech', role: 'Senior Software Engineer' },
    { company: 'Globex', role: 'Backend Engineer - Payments' },
    { company: 'Globex', role: 'Software Intern' },
  ],
};

describe('resumeFacts', () => {
  it('takes the highest qualification and the newest job', () => {
    const f = resumeFacts(content);
    expect(f.education).toMatchObject({ school: 'Sample Institute of Technology', field: 'Computer Science' });
    expect(f.latestJob).toEqual({ company: 'Acme Corp', title: 'Senior Software Engineer II (Contract)' });
    expect(resumeFacts(null)).toEqual({ education: null, latestJob: null });
  });
  it.each([['B.E. Electronics', "Bachelor's Degree"], ['M.Tech', "Master's Degree"], ['MBA', 'Master of Business Administration (M.B.A.)'], ['PhD', 'Doctor of Philosophy (Ph.D.)'], ['Diploma in Design', null]])('%s', (d, level) => {
    expect(degreeLevel(d)).toBe(level);
  });
});

describe('answers taken from the resume', () => {
  const answer = (label: string, options?: string[], key = 'q', c: unknown = content) =>
    resolveAnswer({ key, label, fieldType: options ? 'select' : 'text', options, required: true }, { extra: {} }, [], {
      companyName: 'Rubrik', resumeText: '', resumeCompanies: [], preferredLocations: [], facts: resumeFacts(c),
    } as any).answer;
  it('fills school, degree, field of study and years', () => {
    expect(answer('School', undefined, 'school--0')).toBe('Sample Institute of Technology');
    expect(answer('Degree', ["Associate's Degree", "Bachelor's Degree", "Master's Degree"], 'degree--0')).toBe("Bachelor's Degree");
    expect(answer('Discipline', ['Accounting', 'Computer Science'], 'discipline--0')).toBe('Computer Science');
    expect(answer('End date year', undefined, 'end-year--0')).toBe('2019');
  });
  it('fills the current company and title', () => {
    expect(answer('Current company')).toBe('Acme Corp');
  });
  it('asks when the resume does not say', () => {
    expect(answer('School', undefined, 'school--0', {})).toBeNull();
    expect(answer('Degree', ["Bachelor's Degree"], 'degree--0', { education: [{ institution: 'X', degree: 'Diploma' }] })).toBeNull();
  });
});

describe('settings from the resume', () => {
  it('uses plain role names, without internships or doubles', () => {
    expect(rolesFromResume(content)).toEqual(['Senior Software Engineer', 'Backend Engineer']);
    expect(rolesFromResume({ experience: [{ role: 'Data Science Intern' }] })).toEqual(['Data Science']);
    expect(rolesFromResume({})).toEqual([]);
  });
  it('knows currencies and real time zones', () => {
    expect([currencyFor('India'), currencyFor('Atlantis'), currencyFor(null)]).toEqual(['INR', null, null]);
    expect([isTimeZone('Asia/Kolkata'), isTimeZone('Mars/Base')]).toEqual([true, false]);
  });
});
