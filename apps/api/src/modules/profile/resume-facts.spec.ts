import { describe, expect, it } from 'vitest';
import { resolveAnswer } from './answer-resolver';
import { currencyFor, isTimeZone, rolesFromResume } from './auto-setup';
import { degreeLevel, historyAnswer, monthOf, resumeFacts } from './resume-facts';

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

describe('the latest job, box by box', () => {
  const facts = (job: Record<string, string>) => resumeFacts({ education: content.education, experience: [{ company: 'Acme', role: 'Engineer', ...job }] });
  const all = (f: ReturnType<typeof facts>) =>
    ['company-name-0', 'title-0', 'start-date-month-0', 'start-date-year-0', 'end-date-month-0', 'end-date-year-0', 'current-role-0_1'].map((k) => historyAnswer(k, f));

  it('a job the user still has: no end date', () => {
    expect(all(facts({ startDate: 'Jul 2021', endDate: 'Present' }))).toEqual(['Acme', 'Engineer', 'July', '2021', 'skip', 'skip', 'true']);
    expect(all(facts({ startDate: '2021-07' }))).toEqual(['Acme', 'Engineer', 'July', '2021', 'skip', 'skip', 'true']);
  });
  it('a job that ended', () => expect(all(facts({ startDate: '07/2021', endDate: 'March 2024' }))).toEqual(['Acme', 'Engineer', 'July', '2021', 'March', '2024', 'skip']));
  it('asks for what the resume does not say', () => {
    expect(all(facts({ startDate: '2021', endDate: '2024' }))).toEqual(['Acme', 'Engineer', null, '2021', null, '2024', 'skip']);
    expect(all(facts({}))).toEqual(['Acme', 'Engineer', null, null, null, null, 'skip']);
    expect(historyAnswer('start-date-month-0', undefined)).toBeNull();
  });
  it("Ashby's dates of the highest course", () => expect(historyAnswer('_systemfield_education_history-end-year--0', facts({}))).toBe('2019'));
  it('the highest course', () => expect(['start-month--0', 'start-year--0', 'end-month--0', 'end-year--0'].map((k) => historyAnswer(k, facts({})))).toEqual(['August', '2015', 'May', '2019']));
  it.each([['Sept 2020', 'September'], ['2020', null], ['2020-13', null]])('%s', (d, m) => expect(monthOf(d)).toBe(m));
});
