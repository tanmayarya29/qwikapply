import { describe, it, expect } from 'vitest';
import { detectAnswerCategory, resolveAnswer } from './answer-resolver';
import type { ResolverField, ResolverProfile } from './answer-resolver';

const field = (label: string, options?: string[], o: Partial<ResolverField> = {}): ResolverField => ({
  key: 'q',
  label,
  fieldType: options ? 'radio' : 'text',
  options,
  required: true,
  ...o,
});
const base: ResolverProfile = { firstName: 'Priya', city: 'Mumbai', country: 'India', extra: {} };
const LOCS = ['Mumbai', 'Bengaluru', 'Bangalore', 'India', 'Hyderabad', 'Pune', 'Gurugram', 'Remote'];
const RESUME = 'Skills: Python, SQL, JavaScript, HTML, CSS, PHP, ML. Built great, good Google Cloud pipelines. Experience at Acme Corp and Initech.';
const ctx = (o: Record<string, unknown> = {}) => ({
  companyName: 'Rubrik',
  resumeText: RESUME,
  resumeCompanies: ['Acme Corp', 'Initech'],
  preferredLocations: LOCS,
  ...o,
});
const run = (f: ResolverField, p: ResolverProfile = base, c: any = ctx()) => resolveAnswer(f, p, [], c);
const YN = ['Yes', 'No'];

describe('a whole career, and a budget against the expected pay', () => {
  const p = { ...base, yearsExperience: 4, salaryExpectation: 2_000_000, salaryCurrency: 'INR', salaryPeriod: 'year' } as ResolverProfile;
  it.each([
    ['How many years of software development experience do you have in Python/Java/Go?', undefined, '4'],
    ['How many years of software development experience do you have in Rust/Java/Go?', undefined, null],
    ['How many years of sales experience do you have in Python/Java/Go?', undefined, null],
    ['Max budget for this role is 9 LPA, are you comfortable with it?', YN, 'No'],
    ['Max budget for this role is 25 LPA, are you comfortable with it?', YN, 'Yes'],
  ])('%s', (label, options, want) => expect(run(field(label, options as string[] | undefined), p).answer ?? null).toBe(want));
  it('leaves the budget open when no expected pay is saved', () => expect(run(field('Max budget is 9 LPA, are you comfortable?', YN)).answer ?? null).toBeNull());
});

describe('1. employment history', () => {
  const opts = [
    'I have never been employed by Rubrik or contracted to provide services to Rubrik',
    'I am currently a full/part-time employee for Rubrik',
    'I was previously a full/part-time employee for Rubrik',
  ];
  const label = 'Are you currently or have you ever been employed by Rubrik or contracted to provide services to Rubrik?';
  it('picks the "never" option when the company is not in the work history', () => {
    const r = run(field(label, opts));
    expect(r.answer).toBe(opts[0]);
    expect(r.source).toBe('derived');
    expect(r.basis).toBe('Rubrik not in your work history');
  });
  it('GitLab Yes/No -> No', () => {
    expect(run(field('Have you previously worked at or consulted for GitLab?', YN), base, ctx({ companyName: 'GitLab' })).answer).toBe('No');
  });
  it('matches company names ignoring case and legal suffixes', () => {
    expect(run(field(label, opts), base, ctx({ companyName: 'RUBRIK, Inc.' })).answer).toBe(opts[0]);
  });
  it('does not answer when the company is in the work history (multi-option)', () => {
    expect(run(field(label, opts), base, ctx({ resumeCompanies: ['Rubrik Inc', 'Initech'] })).answer).toBeNull();
  });
  it('company in history + unambiguous "previously worked" Yes/No -> Yes; "currently" stays unanswered', () => {
    const c = ctx({ companyName: 'GitLab', resumeCompanies: ['GitLab'] });
    expect(run(field('Have you previously worked at GitLab?', YN), base, c).answer).toBe('Yes');
    expect(run(field('Are you currently employed by GitLab?', YN), base, c).answer).toBeNull();
  });
  it('company mentioned elsewhere on the resume counts as a connection', () => {
    const c = ctx({ resumeText: `${RESUME} Open source contributor to Rubrik tooling.` });
    expect(run(field(label, opts), base, c).answer).toBeNull();
  });
  it('no answer without any work history on file, or without context', () => {
    expect(run(field(label, opts), base, ctx({ resumeCompanies: [] })).answer).toBeNull();
    expect(resolveAnswer(field(label, opts), base, []).answer).toBeNull();
  });
  it('skips relative/family wording', () => {
    expect(run(field('Is any relative employed by Rubrik?', YN)).answer).toBeNull();
  });
});

describe('3. currently based in', () => {
  const label = 'Are you currently based in Poland or Bangalore, India?';
  it('Mumbai is not Poland or Bangalore -> No', () => {
    const r = run(field(label, YN));
    expect(r.answer).toBe('No');
    expect(r.source).toBe('derived');
  });
  it('Bengaluru profile city matches the Bangalore alias -> Yes', () => {
    expect(run(field(label, YN), { ...base, city: 'Bengaluru' }).answer).toBe('Yes');
  });
  it('Gurgaon/Gurugram and Bombay/Mumbai aliases', () => {
    expect(run(field('Are you based in Gurgaon?', YN), { ...base, city: 'Gurugram' }).answer).toBe('Yes');
    expect(run(field('Are you located in Bombay?', YN)).answer).toBe('Yes');
  });
  it('bare country', () => {
    expect(run(field('Are you currently based in India?', YN)).answer).toBe('Yes');
    expect(run(field('Are you currently based in the US?', YN)).answer).toBe('No');
  });
  it('does not confuse US state abbreviations like CA with Canada', () => {
    expect(run(field('Are you currently based in Canada?', YN), { ...base, city: 'San Francisco', country: 'United States' }).answer).toBe('No');
    expect(run(field('Are you currently based in San Francisco, CA?', YN), { ...base, city: 'San Francisco', country: 'United States' }).answer).toBe('Yes');
    expect(run(field('Are you currently based in San Francisco, CA?', YN), { ...base, city: 'Mumbai', country: 'India' }).answer).toBe('No');
    expect(run(field('Are you currently based in London, CA?', YN), { ...base, city: 'London', country: 'United Kingdom' }).answer).toBeNull();
    expect(run(field('Are you currently based in IN?', YN), { ...base, city: 'Mumbai', country: 'India' }).answer).toBe('Yes');
  });
  it('unknown regions or missing profile city are not judged', () => {
    expect(run(field('Are you based in Karnataka?', YN)).answer).toBeNull();
    expect(run(field(label, YN), { ...base, city: null }).answer).toBeNull();
  });
});

describe('4. "present in <city>" situation', () => {
  const label = 'This role requires candidate to be present in Bengaluru, what best describe your situation';
  const opts = ["I'm looking for remote opportunity only", 'Currently in Bangalore', "I'm elsewhere but can relocate to Bangalore"];
  it('preferred location -> relocate option', () => {
    const r = run(field(label, opts));
    expect(r.answer).toBe("I'm elsewhere but can relocate to Bangalore");
    expect(r.basis).toMatch(/preferred locations/);
  });
  it('willingToRelocate true is enough', () => {
    const c = ctx({ preferredLocations: ['Remote'] });
    expect(run(field(label, opts), { ...base, willingToRelocate: true }, c).answer).toBe("I'm elsewhere but can relocate to Bangalore");
  });
  it('living there -> "Currently in"', () => {
    expect(run(field(label, opts), { ...base, city: 'Bengaluru' }).answer).toBe('Currently in Bangalore');
  });
  it('no evidence (or explicit no-relocation) -> null', () => {
    expect(run(field(label, opts), base, ctx({ preferredLocations: ['Remote'] })).answer).toBeNull();
    expect(run(field(label, opts), { ...base, willingToRelocate: false }, ctx({ preferredLocations: ['Remote'] })).answer).toBeNull();
  });
});

describe('5. office availability', () => {
  const label = 'Are you able to work from our Bangalore office, full-time for the entire 6-month internship period?';
  it('preferred location -> Yes', () => {
    expect(run(field(label, YN)).answer).toBe('Yes');
  });
  it('no evidence -> null', () => {
    expect(run(field(label, YN), base, ctx({ preferredLocations: ['Remote'] })).answer).toBeNull();
  });
  it('never answers No', () => {
    expect(run(field(label, YN), { ...base, willingToRelocate: false }, ctx({ preferredLocations: ['Remote'] })).answer).toBeNull();
  });
});

describe('6. years with named technologies', () => {
  const label = 'How many years of professional, production experience do you have writing Go (Golang) or Ruby?';
  const opts = ['None', 'Less than 1 year', '1-3 Years', '3-6 Years', '6+ Years'];
  it('absent from the resume -> None ("good" and "Google" do not count)', () => {
    const r = run(field(label, opts));
    expect(r.answer).toBe('None');
    expect(r.basis).toMatch(/not found on your resume/);
  });
  it('Go present -> null (and not the generic years rule either)', () => {
    const p = { ...base, yearsExperience: 4 };
    expect(run(field(label, opts), p, ctx({ resumeText: `${RESUME} Wrote services in Go.` })).answer).toBeNull();
    expect(run(field(label, opts), p, ctx({ resumeText: `${RESUME} Used Golang.` })).answer).toBeNull();
  });
  it('Ruby on Rails counts as Ruby', () => {
    expect(run(field(label, opts), base, ctx({ resumeText: 'Built apps in Ruby on Rails' })).answer).toBeNull();
  });
  it('no resume text -> null', () => {
    expect(run(field(label, opts), base, ctx({ resumeText: '' })).answer).toBeNull();
  });
  it('Java is not matched by JavaScript', () => {
    expect(run(field('How many years of experience do you have with Java?', ['None', '1-3 Years']), base, ctx()).answer).toBe('None');
  });
  it('fills total yearsExperience directly when extra.useTotalExperienceForSkills is enabled', () => {
    const p: ResolverProfile = { ...base, yearsExperience: 4, extra: { useTotalExperienceForSkills: true } };
    expect(run(field('How many years of work experience do you have with Dynatrace?*', undefined, { fieldType: 'text' }), p, ctx()).answer).toBe('4');
    expect(run(field('How many years of work experience do you have with Amazon CloudWatch?*', undefined, { fieldType: 'text' }), p, ctx()).answer).toBe('4');
    expect(run(field('How many years of experience do you have with Go?', ['None', '1-3 Years', '3-6 Years', '6+ Years']), p, ctx()).answer).toBe('3-6 Years');
    expect(run(field('How many years of work experience do you have with Dynatrace?*', undefined, { fieldType: 'number' }), p, ctx()).answer).toBe('4');
    expect(run(field('Do you have at least 7+ years of experience with AWS?', YN), p, ctx()).answer).toBe('No');
    // Unchanged when flag is not enabled (default for other users).
    expect(run(field('How many years of work experience do you have with Dynatrace?*', undefined, { fieldType: 'text' }), { ...base, yearsExperience: 4 }, ctx()).answer).toBeNull();
  });
  it('answers Yes/No experience questions from resume text and skills without fabricating', () => {
    const c = ctx({
      resumeText: 'Built LLM-powered APIs with FastAPI, Python, Docker, and AWS.',
      resumeSkills: ['Python', 'FastAPI', 'AWS', 'Docker'],
    });
    expect(run(field('Do you have experience working with cloud platforms such as AWS, GCP, or Azure?', YN), base, c).answer).toBe('Yes');
    expect(run(field('Do you have hands-on experience developing LLM-powered applications and integrating foundation models?', YN), base, c).answer).toBe('Yes');
    // Unlisted tech stays null (never fabricates Yes or No).
    expect(run(field('Do you have experience with Terraform?', YN), base, c).answer).toBeNull();
    // "and" list requires all named technologies on the resume.
    expect(run(field('Do you have experience with AWS and Terraform?', YN), base, c).answer).toBeNull();
    // Years-of-experience questions remain handled by years rules, not Yes/No skill check.
    expect(run(field('Do you have at least 7+ years of experience with AWS?', YN), { ...base, yearsExperience: 4 }, c).answer).toBe('No');
  });
});

describe('late-hours flag', () => {
  it('uses extra.lateHoursOk for overlap / shift questions', () => {
    const q = 'Are you comfortable working a US shift with overlap to Pacific time hours?';
    expect(run(field(q, YN), { ...base, extra: { lateHoursOk: true } }).answer).toBe('Yes');
    expect(run(field(q, YN), { ...base, extra: { lateHoursOk: false } }).answer).toBe('No');
    expect(run(field(q, YN)).answer).toBeNull();
  });
  it('detectAnswerCategory', () => {
    expect(detectAnswerCategory('Will you now or in the future require visa sponsorship?')).toBeNull();
    expect(detectAnswerCategory('Are you willing to relocate?')).toBe('relocation');
    expect(detectAnswerCategory('Are you legally authorized to work in the United States?')).toBeNull();
    expect(detectAnswerCategory('Earliest start date')).toBe('start_date');
    expect(detectAnswerCategory('What is your notice period?')).toBe('notice_period');
    expect(detectAnswerCategory('Can you overlap with US hours?')).toBe('late_hours');
    expect(detectAnswerCategory('I acknowledge that I have read the Privacy Notice')).toBeNull();
    expect(detectAnswerCategory('What do you identify as?')).toBeNull();
    expect(detectAnswerCategory('Why Acme?')).toBeNull();
  });
});

describe('7. latest job, where the job was found, and mailing lists', () => {
  const facts = { education: { school: 'Test University', degree: 'Bachelor of Technology', field: 'Computer Science', start: '2014', end: '2018' }, latestJob: { company: 'Initech', title: 'Senior Engineer' } };
  it.each([
    ['What is the name of your current employer?', 'Initech'],
    ['Who is your current or previous employer?', 'Initech'],
    ['Please provide the name of your current (or most recent) company', 'Initech'],
    ['Where are you currently employed or where were you last employed?', 'Initech'],
    ['What is your current or previous job title?', 'Senior Engineer'],
    ['What was your major field of study?', 'Computer Science'],
    ['What university did you attend?', 'Test University'],
  ])('%s', (q, want) => expect(run(field(q), base, ctx({ facts })).answer).toBe(want));
  it.each(['Tell us about your current role', 'What do you like about your current company?', 'May we contact your current employer?'])(
    'does not take "%s" for a question about the name', (q) => expect(run(field(q), base, ctx({ facts })).answer).toBeNull());

  const heard = field('How did you hear about this job?', ['LinkedIn', 'Company Website (Rubrik Careers)', 'Referral']);
  it('says where the job was found, only when the app found it there', () => {
    expect(run(heard, base, ctx({ fromCareersPage: true })).answer).toBe('Company Website (Rubrik Careers)');
    expect(run(heard).answer).toBeNull();
    const site = field('How did you hear about this job?', ['Job Board', 'Third-party website', 'Acme Website', 'Acme Event']);
    expect(run(site, base, ctx({ fromCareersPage: true })).answer).toBe('Acme Website');
    expect(run(field('How did you hear about us?', ['LinkedIn', 'Glassdoor']), base, ctx({ fromCareersPage: true })).answer).toBeNull();
  });
  it("prefers the user's own answer", () => {
    expect(resolveAnswer(heard, base, [{ question: 'How did you hear about this job?', answer: 'LinkedIn' }], ctx({ fromCareersPage: true })).answer).toBe('LinkedIn');
  });
  it('never signs the user up to mailing lists', () => {
    expect(run(field('Please email me about future job openings', YN)).answer).toBe('No');
    expect(run(field('Do you opt-in to receive WhatsApp messages from Rubrik Recruiting?', YN)).answer).toBe('No');
    expect(run(field('Have you worked in marketing?', YN)).answer).toBeNull();
  });
});
