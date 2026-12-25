import { describe, expect, it } from 'vitest';
import { resolveAnswer } from './answer-resolver';
import type { ResolverField, ResolverProfile, ResolverQAEntry } from './answer-resolver';

/** Questions from public application forms that were once filled with something untrue or meaningless. */
const profile: ResolverProfile = {
  firstName: 'Asha', lastName: 'Rao', email: 'asha@example.com', city: 'Pune', country: 'India',
  willingToRelocate: true, yearsExperience: 5, noticePeriodDays: 30,
  salaryExpectation: 3_000_000, salaryCurrency: 'INR', salaryPeriod: 'year', extra: { lateHoursOk: true },
};
const YN = ['Yes', 'No'];
const ask = (label: string, o: Partial<ResolverField> = {}, p: Partial<ResolverProfile> = {}, qa: ResolverQAEntry[] = []) =>
  resolveAnswer(
    { key: 'q', label, fieldType: o.options ? 'select' : 'text', required: true, ...o },
    { ...profile, ...p },
    qa,
    { companyName: 'Rubrik', resumeText: 'Engineer at Initech. Python.', resumeCompanies: ['Initech'], preferredLocations: ['Pune', 'Gurugram'], facts: { education: { school: 'X', degree: 'B.Tech', field: 'CS', start: '2011', end: '2015' }, latestJob: null } },
  ).answer;

describe('questions that only mention working at the company', () => {
  it.each([
    'Why do you want to work at Rubrik?',
    'What excites you to work at Rubrik?',
    'Are you willing to work at Rubrik on site?',
    'If you answered Rubrik Employee, Rubrik Event, or Other, please specify here:',
    'If you are presently working, or have worked in the past, as a contractor for Rubrik, please provide the dates.',
    'Please type in your answer if you selected "Current Rubrik employee" or "Other"',
  ])('leaves "%s" open', (label) => expect(ask(label)).toBeNull());

  it.each([
    'Do you as a candidate have a personal relationship with a current Rubrik employee?',
    'Do you have any outside business activity (advisory, consulting) that you would continue if you joined Rubrik?',
    'Rubrik employs team members on permanent contracts. Are you open to being employed on a permanent contract?',
    'Do you know anyone employed at Rubrik?',
  ])('never answers "%s" from the work history', (label) => expect(ask(label, { options: YN })).toBeNull());

  it('does not untick an office policy that names the company', () => {
    expect(ask('Rubrik requires contractors and employees on site 3 days. Does that work for you?', { fieldType: 'checkbox' })).toBeNull();
  });

  it.each([
    'Are you a former Rubrik employee?',
    'Are you currently an employee at Rubrik?',
    'Have you been employed, or otherwise engaged, by a Rubrik entity in the past?',
    'Do you currently work for, or have you previously worked for Rubrik?',
    'Are you currently or have you ever worked for Rubrik in any capacity?',
  ])('still answers "%s"', (label) => expect(ask(label, { options: YN })).toBe('No'));

  it('answers in a text box when the question is a yes or no one', () => {
    expect(ask('Have you ever worked at Rubrik? If so, when?')).toBe('No');
  });
});

describe('saved answers', () => {
  it('never gives a bare yes or no to an open question', () => {
    const label = 'Why do you want to work at Rubrik?';
    expect(ask(label, {}, {}, [{ question: label, answer: 'No' }])).toBeNull();
    expect(ask(label, {}, {}, [{ question: label, answer: 'I like backup systems.' }])).toBe('I like backup systems.');
  });
  it('does not reuse what was written about another company', () => {
    const about = (c: string) => `What excites you most about joining ${c} and working with our product engineering team every day?`;
    expect(ask(about('Rubrik'), {}, {}, [{ question: about('Initrode'), answer: 'I admire Initrode.' }])).toBeNull();
  });
});

describe('moving and living', () => {
  const opts = ['Yes, I live in Canada.', 'No, but I am willing to relocate.', 'No, and I am not willing to relocate.'];
  it('never claims to live somewhere because moving is fine', () => {
    expect(ask('Are you located in or willing to relocate to Canada?', { options: opts })).toBe(opts[1]);
    expect(ask('Are you located in or willing to relocate to Canada?', { options: opts.slice(0, 1).concat('No') })).toBeNull();
    expect(ask('This role works from the office in Gurugram. Are you currently based in Gurugram?', { options: YN })).toBe('No');
  });
  it('does not turn being willing to move into a plan', () => {
    const plan = ['Yes, I live there', 'Yes, I plan to relocate', 'No'];
    expect(ask('Do you currently live in, or plan to relocate to, the specified location?', { options: plan })).toBeNull();
    expect(ask('Are you planning to relocate for this position?', { options: YN })).toBeNull();
    expect(ask('Are you planning to relocate for this position?', { options: ['Yes - I plan to relocate or I am willing to relocate', 'No'] })).toBe('Yes - I plan to relocate or I am willing to relocate');
  });
  it('needing to move is not being willing to', () => {
    expect(ask('Would you need to relocate to work from this office?', { options: YN })).toBeNull();
    expect(ask('Do you require relocation assistance?', { options: YN })).toBeNull();
    expect(ask('We will provide relocation assistance. Would you be willing to relocate?', { options: YN })).toBe('Yes');
  });
  it('does not answer an address or a commute with something else', () => {
    expect(ask('What is the address from which you plan on working? If you would need to relocate, please type "relocating".')).toBeNull();
    expect(ask('Are you comfortable commuting to and working from this location?')).toBeNull();
    expect(ask('If located in the US, in what city and state do you reside?')).toBe('Not applicable, I live in India');
    expect(ask('What country and time zone are you based in?')).toBeNull();
    expect(ask('What is your current location (City & Country)?')).toBe('Pune, India');
  });
});

describe('experience in one field is not the whole career', () => {
  it.each([
    'How many years of People Management experience do you have?',
    'How many years of experience do you have in Sales Engineering / Pre-Sales?',
    'Do you have at least 3-5 years of experience with security audits? If yes, please elaborate.',
  ])('leaves "%s"', (label) => expect(ask(label)).toBeNull());
  it.each(['How many years of relevant professional experience do you have?', 'What is your total years of experience? (excluding internships)', 'Years of software engineering experience',
    'Years of full time, industry experience as a software engineer (not counting internships or school work)',
    ])(
    'answers "%s"', (label) => expect(ask(label)).toBe('5'));
});

describe('pay and notice', () => {
  it.each([
    'What is your current base salary?', 'Current Fixed Salary', 'What is your most recent base salary?', 'Current/Expected base salary',
    'Is your compensation expectation aligned with the base salary listed in the JD?',
    'What are your monthly salary expectations?', 'What are your salary expectations (gross EUR)?',
  ])('leaves "%s"', (label) => expect(ask(label)).toBeNull());
  it('gives the expected pay in the unit asked for', () => {
    expect(ask('Expected CTC')).toBe('3000000 INR');
    expect(ask('Expected CTC (LPA)')).toBe('30 LPA');
    expect(ask('Expected CTC', { options: ['20 - 25 LPA', '26 - 30 LPA', '31 - 35 LPA'] })).toBe('26 - 30 LPA');
    expect(ask('What is your expected annual salary (INR)? Please put numbers only.')).toBe('3000000');
  });
  it('counts notice in months where the form does', () => {
    const months = ['Immediate', '1 month', '2 months', '3 months and above'];
    expect(ask('What is your notice period?', { options: months })).toBe('1 month');
    expect(ask('What is your notice period?', { options: months }, { noticePeriodDays: 90 })).toBe('3 months and above');
    expect(ask('Notice Period (months)', { fieldType: 'number' })).toBe('1');
    expect(ask('Notice Period (months)', { fieldType: 'number' }, { noticePeriodDays: 45 })).toBeNull();
  });
});

describe('names and emails', () => {
  it('gives both names when both are asked for', () => {
    expect(ask('First and last name')).toBe('Asha Rao');
    expect(ask('Preferred First & Last Name')).toBe('Asha Rao');
    expect(ask('Legal First Name')).toBe('Asha');
  });
  it('never puts the user in for someone else', () => {
    expect(ask('If you were referred by someone, please list their full name here.')).toBeNull();
    expect(ask("Referrer's email")).toBeNull();
    expect(ask('Please provide your university email address.')).toBeNull();
  });
});

describe('a name on the resume is not a job there', () => {
  const at = (label: string, options: string[], qa: ResolverQAEntry[] = []) =>
    resolveAnswer({ key: 'q', label, fieldType: 'select', options, required: true }, profile, qa, {
      companyName: 'Meta', resumeText: 'Backend engineer. Dashboards for Meta in Python.', resumeCompanies: ['Initech'],
    }).answer;
  it('asks instead of saying yes, or no', () => {
    expect(at('Have you ever worked at Meta before?', YN)).toBeNull();
    expect(at('Have you ever worked at Meta before?', YN, [{ question: 'Have you ever worked at Meta before?', answer: 'No' }])).toBe('No');
  });
  it('does not take the answer given about another company', () => {
    const label = (c: string) => `Have you ever previously been employed by or worked for ${c} in any capacity whatsoever?`;
    expect(at(label('Meta'), YN, [{ question: label('Initech'), answer: 'Yes' }])).toBeNull();
  });
});

describe('the country the work is in', () => {
  const label = 'Please select the country or countries you anticipate working in for the role in which you are applying.';
  const options = ['India', 'Ireland', 'Spain', 'Taiwan'];
  const where = (jobLocation: string, over: Partial<ResolverProfile> = {}, l = label, qa: ResolverQAEntry[] = []) =>
    resolveAnswer({ key: 'q', label: l, fieldType: 'select', options, required: true }, { ...profile, ...over }, qa, { companyName: 'Stripe', jobLocation, jobCountries: [] }).answer;
  it('is the job\'s, not the user\'s', () => {
    expect(where('Dublin, Ireland')).toBe('Ireland');
    expect(where('Taipei, Taiwan')).toBe('Taiwan');
    expect(where('Bengaluru, India')).toBe('India');
    expect(where('Remote', {}, 'From which country will you work?')).toBe('India');
  });
  it('asks when it cannot tell, whatever was said on another form', () => {
    expect(where('Dublin, Ireland; Barcelona, Spain', {}, label, [{ question: label, answer: 'India' }])).toBeNull();
    expect(where('Dublin, Ireland', { willingToRelocate: false })).toBeNull();
    expect(where('Dublin, Ireland', {}, 'What country do you live in?')).toBe('India');
  });
});

describe('contact details', () => {
  const phone = { phone: '+91 90000 00000', githubUrl: 'https://github.com/example' };
  it('go only where they are asked for', () => {
    expect(ask('Please rank the following roles in order of preference: Associate Mobile Engineer, Associate Web Engineer', {}, phone)).toBeNull();
    expect(ask('How would you test a mobile app?', {}, phone)).toBeNull();
    expect(ask('Which GitHub Actions features have you used?', {}, phone)).toBeNull();
    expect(ask('Mobile number', {}, phone)).toBe(phone.phone);
    expect(ask('Mobile', {}, phone)).toBe(phone.phone);
    expect(ask('GitHub profile', {}, phone)).toBe(phone.githubUrl);
  });
});

describe('answers that depend on the job or the day', () => {
  const forJob = (label: string, jobLocation: string | null, p: Partial<ResolverProfile> = {}, options?: string[], end = '2023-07') =>
    resolveAnswer({ key: 'q', label, fieldType: options ? 'select' : 'text', options, required: true }, { ...profile, ...p }, [], {
      companyName: 'Rubrik', jobLocation, jobCountries: [], facts: { education: { school: 'X', degree: 'B.Tech', field: 'CS', start: '2019', end }, latestJob: null },
    }).answer;
  it('keeps pay in the home currency for jobs at home', () => {
    expect(forJob('Salary expectations', 'Bengaluru, India')).toBe('3000000 INR');
    expect(forJob('Salary expectations', 'London, United Kingdom')).toBeNull();
    expect(forJob('Salary expectations (INR)', 'London, United Kingdom')).toBe('3000000 INR');
  });
  it('never offers to start before the notice period ends', () => {
    const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    expect(forJob('When can you start?', null, { earliestStartDate: iso(5) })).toBe(iso(30));
    expect(forJob('When can you start?', null, { earliestStartDate: iso(90) })).toBe(iso(90));
  });
  it('counts only the years since the degree when internships are left out', () => {
    const now = new Date();
    const end = `${now.getFullYear() - 3}-01-01`;
    const label = 'How many years of relevant, post college work experience do you have?';
    expect(forJob(label, null, {}, undefined, end)).toBe('3');
    expect(forJob(label, null, {}, undefined, '')).toBeNull();
    expect(forJob('How many years of experience do you have?', null, {}, undefined, end)).toBe('5');
  });
  it('does not name a degree for a date, a city for a state, or late hours for a rota', () => {
    expect(forJob('What is your actual or expected graduation date for your highest level of education?', null)).toBeNull();
    expect(forJob('Highest level of education', null)).toBe('B.Tech');
    expect(forJob('In what city and state is your primary residence?', null)).toBeNull();
    expect(forJob('Are you flexible to work any shift in a 24x7 window, including evenings and weekends?', null, {}, YN)).toBeNull();
  });
  it('asks for the country when the job names none', () => {
    const label = 'Please select the country or countries you anticipate working in for the role in which you are applying.';
    for (const place of [null, '', 'N/A', 'na', '-', 'TBD']) expect(forJob(label, place, {}, ['India', 'Ireland'])).toBeNull();
    expect(forJob(label, 'Remote', {}, ['India', 'Ireland'])).toBe('India');
  });
});
