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
const base: ResolverProfile = { firstName: 'Priya', city: 'Mumbai', country: 'India', eeoOptIn: false, eeo: {}, extra: {} };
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

describe('2. EEO identity wording', () => {
  const opts = ['Male', 'Female', 'Prefer not to say'];
  it.each(['What do you identify as?', 'Gender identity', 'Preferred pronouns'])('declines %s', (label) => {
    const r = run(field(label, opts));
    expect(r).toMatchObject({ answer: 'Prefer not to say', source: 'eeo_decline' });
  });
  it('never uses the QA bank for EEO', () => {
    const r = resolveAnswer(field('What do you identify as?', ['Male', 'Female']), base, [{ question: 'What do you identify as?', answer: 'Female' }], ctx());
    expect(r.answer).toBeNull();
  });
  it('free-text pronouns is left empty', () => {
    expect(run(field('Pronouns')).answer).toBeNull();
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
});

describe('7. privacy acknowledgement', () => {
  const label = 'I acknowledge that I have read Rubrik’s Candidate Privacy Notice and consent to the processing of my data';
  it('answers only with the standing consent flag', () => {
    const p = { ...base, extra: { acknowledgePrivacyNotices: true } };
    const r = run(field(label, ['Yes']), p);
    expect(r).toMatchObject({ answer: 'Yes', source: 'derived' });
    expect(run(field(label, ['Yes'], { fieldType: 'checkbox' }), p).answer).toBe('true');
  });
  it('flag absent or false -> null', () => {
    expect(run(field(label, ['Yes'])).answer).toBeNull();
    expect(run(field(label, ['Yes']), { ...base, extra: { acknowledgePrivacyNotices: false } }).answer).toBeNull();
    expect(run(field(label, ['Yes']), { ...base, extra: { acknowledgePrivacyNotices: 'true' } }).answer).toBeNull();
  });
});

describe('8. late-hours flag + sponsorship polarity', () => {
  it('uses extra.lateHoursOk for overlap / shift questions', () => {
    const q = 'Are you comfortable working a US shift with overlap to Pacific time hours?';
    expect(run(field(q, YN), { ...base, extra: { lateHoursOk: true } }).answer).toBe('Yes');
    expect(run(field(q, YN), { ...base, extra: { lateHoursOk: false } }).answer).toBe('No');
    expect(run(field(q, YN)).answer).toBeNull();
  });
  it('"without sponsorship" inverts requiresSponsorship', () => {
    expect(run(field('Can you work without sponsorship?', YN), { ...base, requiresSponsorship: false }).answer).toBe('Yes');
    expect(run(field('Will you require sponsorship?', YN), { ...base, requiresSponsorship: false }).answer).toBe('No');
  });
  it('detectAnswerCategory', () => {
    expect(detectAnswerCategory('Will you now or in the future require visa sponsorship?')).toBe('sponsorship');
    expect(detectAnswerCategory('Are you willing to relocate?')).toBe('relocation');
    expect(detectAnswerCategory('Are you legally authorized to work in the United States?')).toBe('work_authorization');
    expect(detectAnswerCategory('Earliest start date')).toBe('start_date');
    expect(detectAnswerCategory('What is your notice period?')).toBe('notice_period');
    expect(detectAnswerCategory('Can you overlap with US hours?')).toBe('late_hours');
    expect(detectAnswerCategory('I acknowledge that I have read the Privacy Notice')).toBe('privacy_ack');
    expect(detectAnswerCategory('What do you identify as?')).toBeNull();
    expect(detectAnswerCategory('Why Acme?')).toBeNull();
  });
});
