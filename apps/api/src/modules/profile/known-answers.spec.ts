import { describe, expect, it } from 'vitest';
import { matchDaysOption } from '../../common/form-rules/option-match';
import { questionIdentity, resolveAnswer, saysTooLittle, type ResolverField, type ResolverProfile } from './answer-resolver';
import { resumeFacts, resumeSkills } from './resume-facts';

const YN = ['Yes', 'No'];
const profile: ResolverProfile = { firstName: 'Asha', lastName: 'Rao', city: 'Pune', country: 'India', willingToRelocate: true, noticePeriodDays: 30, yearsExperience: 4 };
const facts = { education: { school: 'S', degree: 'B.Tech', field: 'CS', start: '2015', end: '2019' }, latestJob: { company: 'Acme', title: 'Engineer' }, studiesEnded: true };
const ctx = { companyName: 'Redis', resumeCompanies: ['Acme'], resumeSkills: ['Redis', 'Python'], resumeText: 'Built caches with Redis at Acme.', facts };
const ask = (label: string, options?: string[], over: { profile?: ResolverProfile; ctx?: object; qa?: { question: string; answer: string }[]; type?: ResolverField['fieldType'] } = {}) =>
  resolveAnswer({ key: 'q', label, fieldType: over.type ?? (options ? 'select' : 'text'), options, required: true }, over.profile ?? profile, over.qa ?? [], { ...ctx, ...over.ctx }).answer;

describe('questions the resume and profile already settle', () => {
  it('a technology in the skills list is not an employer', () => {
    expect(ask('Have you ever worked at Acmedb before?', YN, { ctx: { companyName: 'Acmedb', resumeText: 'Caches with Acmedb.', resumeSkills: ['Acmedb'] } })).toBe('No');
    expect(ask('Have you ever worked at Acmedb before?', YN, { ctx: { companyName: 'Acmedb', resumeText: 'Caches with Acmedb.', resumeSkills: [] } })).toBeNull();
    expect(ask('Have you ever worked at Acmedb before?', YN, { ctx: { companyName: 'Acmedb', resumeSkills: ['Acmedb'], resumeText: 'Contracted at Acmedb for a year.' } })).toBeNull();
    expect(ask('Have you ever worked at Acmedb before?', YN, { ctx: { companyName: 'Acmedb', resumeCompanies: ['Acmedb'] } })).toBe('Yes');
  });

  it('a company known for its product is not an employer because a project used it', () => {
    const at = (resumeText: string) => ask('Have you ever worked at MongoDB before?', YN, { ctx: { companyName: 'MongoDB', resumeText } });
    expect(at('Order service: Python, MongoDB, Docker.')).toBe('No');
    expect(at('Worked at MongoDB on drivers.')).toBeNull();
    expect(ask('Have you ever worked at Meta before?', YN, { ctx: { companyName: 'Meta', resumeText: 'Ads dashboard for Meta.' } })).toBeNull();
  });

  it('a follow-up for people in another country', () => {
    const label = 'If located in the US, in what city and state do you reside?';
    expect(ask(label)).toBe('Not applicable, I live in India');
    expect(ask(label, undefined, { profile: { ...profile, country: 'United States' } })).toBeNull();
    expect(ask('If located in India, in what city do you reside?')).toBeNull();
  });

  it('an auditor named in a long question', () => {
    const no = 'No - I have never been employed by PwC';
    expect(ask('Please let us know whether you have previously worked at, or if currently working at PricewaterhouseCoopers (PwC), who is our auditor.', ['Yes - I have worked at PwC', no])).toBe(no);
  });

  it('latest employer, studies and legal name', () => {
    expect(ask('Where have you most recently worked?')).toBe('Acme');
    expect(ask('Are you currently in full-time education?', YN)).toBe('No');
    expect(ask('Are you currently a student?', YN, { ctx: { facts: { ...facts, studiesEnded: undefined } } })).toBeNull();
    expect(ask('What is your Legal Name?')).toBe('Asha Rao');
  });

  it('a least number of years', () => {
    expect(ask("Do you have at least four years' experience?", YN)).toBe('Yes');
    expect(ask('Do you have at least 6 years of full time experience?', YN)).toBe('No');
    // Four years in total, but the degree ended too recently for four full-time ones.
    expect(ask('Do you have at least 4 years of full time experience?', YN, { ctx: { facts: { ...facts, education: { ...facts.education, end: String(new Date().getFullYear() - 1) } } } })).toBeNull();
    expect(ask('Do you have at least 2 years of experience shipping LLM applications?', YN)).toBeNull();
    // Ashby's Yes and No buttons, and "industry", which leaves internships out.
    const industry = 'Do you have at least four years of industry experience in software engineering?';
    const recent = { facts: { ...facts, education: { ...facts.education, end: String(new Date().getFullYear() - 1) } } };
    expect(ask(industry, YN, { type: 'checkbox' })).toBe('true');
    expect(ask(industry, YN, { type: 'checkbox', ctx: recent })).toBeNull();
    expect(ask(industry.replace('four', 'six'), YN, { type: 'checkbox' })).toBe('false');
    expect(ask('Do you have at least seven years of experience with AWS?', YN)).toBe('No');
    expect(ask('Do you have at least two years of experience with AWS?', YN)).toBeNull();
  });

  it('where the user lives, when the job’s own city comes first', () => {
    const label = 'This is a Hybrid role based in Chennai (2 days at office per week). Are you currently based in Chennai?';
    expect(ask(label)).toBe('No, I live in Pune, but I am willing to relocate.');
    expect(ask(label, undefined, { profile: { ...profile, city: 'Chennai' } })).toBe('Yes');
  });

  it('a wish the user gave before, also for a job abroad', () => {
    const label = 'If this role offers the option to work from a remote location, do you plan to work remotely?';
    const yes = 'Yes, I intend to work remotely.';
    const abroad = { jobLocation: 'San Francisco, CA', jobCountries: ['united states'] };
    expect(ask(label, [yes, 'No, I intend to work from an office location.'], { ctx: abroad, qa: [{ question: label, answer: yes }] })).toBe(yes);
  });

  it('where the job was found, when only "Job board" fits', () => {
    const how = (options: string[]) => ask('How did you hear about Acme?', options, { ctx: { fromCareersPage: true } });
    expect(how(["I'm a user", 'Job board', 'Referral', 'Other (please specify)'])).toBe('Job board');
    expect(how(['Company website', 'Job board'])).toBe('Company website');
    expect(how(["I'm a user", 'Referral'])).toBeNull();
    expect(how(['LinkedIn', 'Other job boards', 'Referral from a team member', 'Other'])).toBe('Other');
    expect(how(['Company website', 'Other'])).toBe('Company website');
  });

  it('notice period in weeks and in other words', () => {
    expect(matchDaysOption(30, ['Immediately', 'Up to 4 weeks', '5-8 weeks'])).toBe('5-8 weeks');
    expect(ask('How soon are you able to join if selected?')).toBe('30 days');
  });
});

describe('resume facts', () => {
  it('knows when all studies ended', () => {
    const at = (end: string) => resumeFacts({ education: [{ school: 'S', degree: 'B.Tech', endDate: end }] }, new Date('2026-06-01')).studiesEnded;
    expect(at('2023')).toBe(true);
    expect(at('Present')).toBeUndefined();
    expect(at('2026')).toBeUndefined();
  });

  it('reads skills however they are stored', () => {
    expect(resumeSkills({ skills: ['Go', 'Redis'] })).toEqual(['Go', 'Redis']);
    expect(resumeSkills({ skills: { databases: ['MongoDB'], tools: 'Docker, Git' } })).toEqual(['MongoDB', 'Docker', 'Git']);
    expect(resumeSkills({ skills: [{ name: 'Rust' }] })).toEqual(['Rust']);
  });
});

describe('one question in other words', () => {
  const same = (a: string, b: string) => questionIdentity(a, null) === questionIdentity(b, null);

  it('postal code and expected salary', () => {
    expect(same('What is your home Zip Code?', "What's your postal code?")).toBe(true);
    expect(same('What are your salary expectations?', 'Salary Expectation')).toBe(true);
    expect(same('Salary Expectations? (job in United States: amount in USD)', 'What are your salary expectations? (job in United States: amount in USD)')).toBe(true);
  });

  it('how did you hear, notice, serving notice, English fluency and current/expected pay', () => {
    expect(same('How did you hear about Temporal?', 'How did you first hear about SurveyMonkey?')).toBe(true);
    expect(same('How’d you hear about this role?', 'How did you hear about this job?')).toBe(true);
    expect(same('What is your Notice Period', 'What is your official notice period ?')).toBe(true);
    expect(same('Are you currently serving your notice period?', 'If you are currently employed, are you serving your notice period?')).toBe(true);
    expect(same('Are you fluent and able to conduct business in the English Language (both spoken and written)?', 'Are you fluent in English?')).toBe(true);
    expect(same('Current CTC', 'Current Compensation')).toBe(true);
    expect(same('What is your current annual salary? (in LPA)', 'Current Salary (LPA)')).toBe(true);
    // Incompatible modifiers stay distinct.
    expect(same('What is your current annual salary? (in LPA)', 'What is your current fixed annual CTC (in INR)?')).toBe(false);
    expect(same('Current CTC', 'Expected CTC')).toBe(false);
    expect(same('Notice period', 'Are you currently serving your notice period?')).toBe(false);
    expect(same('How did you hear about us? If referral, please specify', 'How did you hear about this job?')).toBe(false);
  });

  it('correlates saved answers across paraphrases and converts INR/LPA safely', () => {
    expect(ask('If you are currently employed, are you serving your notice period?', YN, {
      qa: [{ question: 'Are you currently serving your notice period?', answer: 'No' }],
    })).toBe('No');
    expect(ask('Are you fluent in English (spoken and written)?', YN, {
      qa: [{ question: 'Are you fluent and able to conduct business in the English Language (both spoken and written)?', answer: 'Yes' }],
    })).toBe('Yes');
    expect(ask('How did you hear about Acme?', ['LinkedIn', 'Website', 'Referral'], {
      qa: [{ question: 'How did you hear about Temporal?', answer: 'linkedin' }],
    })).toBe('LinkedIn');
    expect(ask('What is your current annual salary? (in LPA)', undefined, {
      qa: [{ question: 'What is your current annual salary? (in INR)', answer: '3500000' }],
    })).toBe('35 LPA');
    expect(ask('What is your current annual salary? (in INR)', undefined, {
      qa: [{ question: 'What is your current annual salary? (in LPA)', answer: '25' }],
    })).toBe('2500000');
    // Does not leak current salary into expected salary or vice versa.
    expect(ask('What is your current annual salary? (in INR)', undefined, {
      profile: { ...profile, salaryExpectation: undefined },
      qa: [{ question: 'What is your expected annual salary? (in INR)', answer: '4000000' }],
    })).toBeNull();
    // Serving notice never receives "30 days" from noticePeriodDays.
    expect(ask('Are you currently serving your notice period?', undefined, { qa: [] })).toBeNull();
    // Conditional serving-notice follow-up answers Not applicable when serving notice is No.
    expect(ask('If you are currently serving your notice period, when would be your last working day?', undefined, {
      qa: [{ question: 'Are you currently serving your notice period?', answer: 'No' }],
    })).toBe('Not applicable');
    expect(same('Where have you learned about Samsara?', 'How did you hear about this job?')).toBe(true);
    // Review regression tests: skill/learning questions must NOT collide with referral source.
    expect(same('Where did you learn Python?', 'How did you hear about this job?')).toBe(false);
    expect(same('How did you learn Java?', 'How did you hear about this job?')).toBe(false);
    // Unmarked 6-digit salary (e.g. USD) must NOT convert to INR LPA.
    expect(ask('What is your current annual salary? (in LPA)', undefined, {
      qa: [{ question: 'What is your current annual salary?', answer: '150000' }],
    })).toBeNull();
    // Explicit USD salary must NOT convert to INR LPA.
    expect(ask('What is your current annual salary? (in LPA)', undefined, {
      qa: [{ question: 'What is your current annual salary? (in USD)', answer: '150000' }],
    })).toBeNull();
    // Expected salary modifiers stay unified and distinct.
    expect(same('Expected CTC', 'Expected salary')).toBe(true);
    expect(same('Expected base salary', 'Expected total salary')).toBe(false);
    // Exact saved answer to conditional serving-notice question wins over derived "Not applicable".
    expect(ask('If you are currently serving your notice period, when would be your last working day?', undefined, {
      qa: [
        { question: 'Are you currently serving your notice period?', answer: 'No' },
        { question: 'If you are currently serving your notice period, when would be your last working day?', answer: '2026-12-31' },
      ],
    })).toBe('2026-12-31');
  });

  it.each([
    ['Salary Expectations? (job in United States: amount in USD)', 'Salary Expectations? (job in Germany: amount in EUR)'],
    ['Salary Expectations?', 'Current salary and salary expectations'],
    ['Salary Expectations?', 'What are your monthly salary expectations?'],
    ['Salary Expectations?', 'Total compensation expectations'],
    ['Zip code', 'Zip code of your employer'],
  ])('%s is not %s', (a, b) => expect(same(a, b)).toBe(false));
});

describe('years, whereabouts and the name to use', () => {
  it.each([
    'Do you have 7+ years experience working as a full stack engineer?',
    'Do you have a minimum of 5 years of experience building in AWS (with Terraform)?',
    'Do you have over 6 years experience working in Data Engineering?',
  ])('%s: nobody has more years in one field than in all', (q) => expect(ask(q, YN)).toBe('No'));

  it('Yes/No buttons get the same answer', () => expect(ask('Do you have a minimum of 7 years of experience building software?', YN, { type: 'checkbox' })).toBe('false'));

  it.each([
    'Do you have 3+ years of experience in QA?',
    'Do you have more than 4 years of experience?',
    "Do you have 5+ years of experience, or a Master's degree and 2+ years?",
    'Do you have 5+ years of experience in AWS or equivalent training?',
  ])('%s is still asked', (q) => expect(ask(q, YN)).toBeNull());

  it('the total in other words', () => {
    expect(ask('Total year of experience?')).toBe('4');
    expect(ask('Do you have more than 3+ years of experience?', YN)).toBe('Yes');
  });

  it('where the user lives', () => {
    expect(ask('Where are you currently located?')).toBe('Pune, India');
    expect(ask('Where do you currently live?', ['Germany', 'India', 'Kenya'])).toBe('India');
    expect(ask('Where do you currently live?', ['Berlin office', 'London office'])).toBeNull();
  });

  it('the name to use', () => expect(ask("What's the name you'd prefer us to use throughout the interview process?")).toBe('Asha'));
});

describe('answers that say too little', () => {
  it.each([
    ['Describe your experience with GPU clusters', 'agents'],
    ['Tell us about working remotely: what worked and what did not?', 'Multiuser management'],
    ['Have you worked at a product company? If yes, name the company and your tenure', 'Yes'],
    ['Why do you want to work at Palantir?', 'na'],
    ['Where do you plan on working from (for payroll tax purposes)?', 'anywhere'],
    ['How many years on each skill?', '4'],
    ['How many years on each skill?', 'Yes 4 years'],
    ["If this company didn't exist, what would you do? (200 words)", 'na'],
    ["Pick one AI workflow you've built. Walk us through what triggers it. (Please share a link or screenshot!)", 'ai k8s observability'],
    ['Have you led a team? Please describe.', 'Yes'],
    ['We value ownership. Describe a project you owned.', 'Yes'],
    ['At Acme we write a lot. Why do you want to join?', 'Yes'],
  ])('%s: %s', (label, answer) => {
    expect(saysTooLittle(label, answer)).toBe(true);
    expect(ask(label, undefined, { qa: [{ question: label, answer }], type: 'textarea' })).not.toBe(answer);
  });

  it.each([
    ['Have you worked at a product company? If yes, name the company', 'No'],
    ['If yes, please describe', 'N/A'],
    ['To the best of your knowledge, do you have any relatives at Acme? (A relative is defined as someone who is close.)', 'No'],
    ['May we share your resume with partners who have open roles?', 'Yes'],
    ['We expect the smart use of these tools when you join us, so we understand if you used AI to shape your application.', 'Yes'],
    ['Please share my resume and contact information with external partners for job seeking purposes.', 'Yes'],
    ['Tell us about something you built', 'https://acme.dev'],
    ['Describe any accommodations you need', 'None'],
    ['Reason for job change', 'culture'],
    ['How did you hear about us?', 'LinkedIn'],
    ['Which city do you live in?', 'Pune'],
    ['Describe a tool you built', 'A deploy tool in Go'],
  ])('%s: %s is enough', (label, answer) => expect(saysTooLittle(label, answer)).toBe(false));
});
