import { describe, it, expect } from 'vitest';
import { normalizeQuestion, resolveAnswer, ResolverField, ResolverProfile } from './answer-resolver';

const f = (label: string, o: Partial<ResolverField> = {}): ResolverField => ({
  key: 'q',
  label,
  fieldType: 'text',
  required: true,
  ...o,
});
const profile: ResolverProfile = {
  firstName: 'Asha',
  lastName: 'Rao',
  email: 'asha@example.com',
  phone: '+91 98765 43210',
  city: 'Bengaluru',
  country: 'India',
  linkedinUrl: 'https://linkedin.com/in/asha',
  githubUrl: 'https://github.com/asha',
  portfolioUrl: 'https://asha.dev',
  workAuthorization: { IN: 'citizen', US: 'needs_sponsorship', CA: 'work_visa' },
  requiresSponsorship: true,
  willingToRelocate: false,
  salaryExpectation: 120000,
  salaryCurrency: 'USD',
  salaryPeriod: 'year',
  noticePeriodDays: 30,
  earliestStartDate: new Date('2026-01-15T00:00:00Z'),
  yearsExperience: 6,
  eeoOptIn: false,
  eeo: {},
};
const r = (label: string, o: Partial<ResolverField> = {}, p: ResolverProfile = profile, qa: any[] = []) =>
  resolveAnswer(f(label, o), p, qa);
const YN = ['Yes', 'No'];

describe('normalizeQuestion', () => {
  it('lowercases, strips punctuation, asterisks and (required)', () => {
    expect(normalizeQuestion('  Why do you want to work here? * (Required) ')).toBe('why do you want to work here');
  });
  it('collapses whitespace', () => {
    expect(normalizeQuestion('First\n  Name')).toBe('first name');
  });
  it('keeps unicode letters and digits', () => {
    expect(normalizeQuestion('Año 2024!')).toBe('año 2024');
  });
  it('handles empty', () => {
    expect(normalizeQuestion('')).toBe('');
  });
});

describe('resolveAnswer identity fields', () => {
  it.each([
    ['First Name', 'Asha'],
    ['First name *', 'Asha'],
    ['Last Name', 'Rao'],
    ['Surname', 'Rao'],
    ['Full Name', 'Asha Rao'],
    ['Name', 'Asha Rao'],
    ['Email Address', 'asha@example.com'],
    ['E-mail', 'asha@example.com'],
    ['Phone Number', '+91 98765 43210'],
    ['Mobile', '+91 98765 43210'],
    ['LinkedIn Profile', 'https://linkedin.com/in/asha'],
    ['GitHub URL', 'https://github.com/asha'],
    ['Website', 'https://asha.dev'],
    ['Portfolio URL', 'https://asha.dev'],
    ['City', 'Bengaluru'],
    ['Country', 'India'],
    ['Current location', 'Bengaluru, India'],
  ])('%s -> %s', (label, expected) => {
    const res = r(label);
    expect(res.answer).toBe(expected);
    expect(res.source).toBe('profile');
    expect(res.confidence).toBeGreaterThan(0.9);
  });

  it('falls back to the field key when label is empty', () => {
    expect(resolveAnswer({ key: 'first_name', label: '', fieldType: 'text', required: true }, profile, []).answer).toBe('Asha');
    expect(resolveAnswer({ key: 'emailAddress', label: '', fieldType: 'email', required: true }, profile, []).answer).toBe('asha@example.com');
  });

  it('returns null when profile value is missing', () => {
    expect(r('First Name', {}, {}).answer).toBeNull();
    expect(r('Full name', {}, { firstName: 'A' }).answer).toBe('A');
  });

  it('never fills file fields', () => {
    expect(r('Resume', { fieldType: 'file' }).answer).toBeNull();
  });

  it('does not answer phone type / country code', () => {
    expect(r('Phone type').answer).toBeNull();
  });

  it('does not guess address-like fields', () => {
    expect(r('Street address').answer).toBeNull();
    expect(r('Zip code').answer).toBeNull();
  });
});

describe('work authorization & sponsorship', () => {
  it('uses country named in the label', () => {
    expect(r('Are you legally authorized to work in the United States?', { fieldType: 'radio', options: YN }).answer).toBe('No');
    expect(r('Are you authorized to work in Canada?', { fieldType: 'radio', options: YN }).answer).toBe('Yes');
    expect(r('Are you authorized to work in India?', { fieldType: 'radio', options: YN }).answer).toBe('Yes');
  });
  it('falls back to profile country when label names none', () => {
    expect(r('Are you authorized to work in this country?', { fieldType: 'radio', options: YN }).answer).toBe('Yes');
  });
  it('null for a country with no recorded status', () => {
    expect(r('Are you authorized to work in Germany?', { fieldType: 'radio', options: YN }).answer).toBeNull();
  });
  it('sponsorship maps boolean', () => {
    expect(r('Will you now or in the future require sponsorship?', { fieldType: 'radio', options: YN }).answer).toBe('Yes');
    expect(r('Do you require visa sponsorship?', { fieldType: 'radio', options: YN }, { ...profile, requiresSponsorship: false }).answer).toBe('No');
  });
  it('sponsorship null when unknown', () => {
    expect(r('Do you require sponsorship?', {}, { ...profile, requiresSponsorship: null }).answer).toBeNull();
  });
  it('"authorized without sponsorship" combines both', () => {
    const label = 'Are you authorized to work in Canada without sponsorship?';
    expect(r(label, { fieldType: 'radio', options: YN }, { ...profile, requiresSponsorship: false }).answer).toBe('Yes');
    expect(r(label, { fieldType: 'radio', options: YN }).answer).toBe('No');
    expect(r('Are you authorized to work in the United States without sponsorship?', { fieldType: 'radio', options: YN }, { ...profile, requiresSponsorship: false }).answer).toBeNull();
  });
  it('relocation', () => {
    expect(r('Are you willing to relocate?', { fieldType: 'select', options: YN }).answer).toBe('No');
    expect(r('Willing to relocate?', {}, { ...profile, willingToRelocate: true }).answer).toBe('Yes');
  });
  it('checkbox boolean is not auto-resolved from profile rules', () => {
    expect(r('Are you willing to relocate?', { fieldType: 'checkbox' }).answer).toBeNull();
  });
});

describe('option validation', () => {
  it('maps booleans to yes/no-like options', () => {
    expect(r('Are you willing to relocate?', { fieldType: 'radio', options: ['Yes, I am', 'No, I am not'] }).answer).toBe('No, I am not');
    expect(r('Do you require sponsorship?', { fieldType: 'select', options: ['Yes, I will require sponsorship', 'No, I will not'] }).answer).toBe('Yes, I will require sponsorship');
  });
  it('returns null when no yes/no option fits', () => {
    expect(r('Are you willing to relocate?', { fieldType: 'select', options: ['Maybe', 'Possibly'] }).answer).toBeNull();
  });
  it('ignores N/A option and refuses ambiguity', () => {
    expect(r('Are you willing to relocate?', { fieldType: 'select', options: ['Yes', 'No', 'N/A'] }).answer).toBe('No');
    expect(r('Are you willing to relocate?', { fieldType: 'select', options: ['No', 'No, never'] }).answer).toBeNull();
  });
  it('select for country must be an option', () => {
    expect(r('Country', { fieldType: 'select', options: ['India', 'Canada'] }).answer).toBe('India');
    expect(r('Country', { fieldType: 'select', options: ['Canada', 'Mexico'] }).answer).toBeNull();
  });
  it('matches option case-insensitively and returns the option text verbatim', () => {
    expect(r('Country', { fieldType: 'select', options: ['INDIA', 'Canada'] }).answer).toBe('INDIA');
  });
  it('subset match only when unique', () => {
    const p = { ...profile, country: 'United States' };
    expect(r('Country', { fieldType: 'select', options: ['United States of America', 'Canada'] }, p).answer).toBe('United States of America');
    expect(r('Country', { fieldType: 'select', options: ['United States of America', 'United States Minor Outlying Islands'] }, p).answer).toBeNull();
  });
  it('years of experience picks the containing range', () => {
    const options = ['0-2 years', '3-5 years', '6-9 years', '10+ years'];
    expect(r('How many years of experience do you have?', { fieldType: 'select', options }).answer).toBe('6-9 years');
    expect(r('Years of experience', { fieldType: 'select', options }, { ...profile, yearsExperience: 12 }).answer).toBe('10+ years');
    expect(r('Years of experience', { fieldType: 'select', options }, { ...profile, yearsExperience: 1 }).answer).toBe('0-2 years');
  });
  it('overlapping ranges are ambiguous -> null', () => {
    expect(r('Years of experience', { fieldType: 'select', options: ['0-5', '5-10'] }, { ...profile, yearsExperience: 5 }).answer).toBeNull();
  });
});

describe('numbers, dates', () => {
  it('years of experience text', () => {
    expect(r('Total years of professional experience').answer).toBe('6');
  });
  it('salary formats with currency', () => {
    expect(r('Salary expectations').answer).toBe('120000 USD');
    expect(r('Expected salary', { fieldType: 'number' }).answer).toBe('120000');
    expect(r('Desired compensation', {}, { ...profile, salaryPeriod: 'month', salaryCurrency: 'EUR' }).answer).toBe('120000 EUR per month');
  });
  it('salary null when not set', () => {
    expect(r('Salary expectations', {}, { ...profile, salaryExpectation: null }).answer).toBeNull();
  });
  it('notice period', () => {
    expect(r('Notice period').answer).toBe('30 days');
    expect(r('Notice period', {}, { ...profile, noticePeriodDays: 0 }).answer).toBe('Immediately');
    expect(r('Notice period (days)', { fieldType: 'number' }).answer).toBe('30');
  });
  it('start date as ISO', () => {
    expect(r('Earliest start date', { fieldType: 'date' }).answer).toBe('2026-01-15');
    expect(r('When can you start?').answer).toBe('2026-01-15');
    expect(r('Start date', {}, { ...profile, earliestStartDate: null }).answer).toBeNull();
  });
  it('pronouns and "how did you hear" are never answered', () => {
    expect(r('Pronouns').answer).toBeNull();
    expect(r('How did you hear about us?').answer).toBeNull();
  });
});

describe('EEO', () => {
  const gender = ['Male', 'Female', 'Non-binary', 'Decline to self-identify'];
  it('declines when not opted in', () => {
    const res = r('Gender', { fieldType: 'select', options: gender });
    expect(res).toMatchObject({ answer: 'Decline to self-identify', source: 'eeo_decline' });
  });
  it.each([
    ['What is your race/ethnicity?', ["I don't wish to answer", 'Asian', 'White']],
    ['Veteran status', ['I am a veteran', 'Prefer not to say']],
    ['Disability status', ['Yes', 'No', 'I do not want to answer', 'Prefer not to disclose']],
    ['Are you Hispanic/Latino?', ['Yes', 'No', 'Decline to answer']],
  ])('%s -> decline option', (label, options) => {
    const res = r(label, { fieldType: 'radio', options });
    expect(res.source).toBe('eeo_decline');
    expect(options).toContain(res.answer);
    expect(res.answer).toMatch(/decline|prefer not|don't wish|do not want|disclose/i);
  });
  it('null when no decline option exists', () => {
    expect(r('Gender', { fieldType: 'select', options: ['Male', 'Female'] }).answer).toBeNull();
  });
  it('free text EEO gets a decline string', () => {
    expect(r('Gender').answer).toBe('Decline to self-identify');
  });
  it('uses profile.eeo when opted in', () => {
    const p = { ...profile, eeoOptIn: true, eeo: { gender: 'Female' } };
    expect(r('Gender', { fieldType: 'select', options: gender }, p)).toMatchObject({ answer: 'Female', source: 'profile' });
  });
  it('opted in but value not among options falls to decline', () => {
    const p = { ...profile, eeoOptIn: true, eeo: { gender: 'Agender' } };
    expect(r('Gender', { fieldType: 'select', options: gender }, p).source).toBe('eeo_decline');
  });
  it('opted in but category missing -> decline', () => {
    const p = { ...profile, eeoOptIn: true, eeo: {} };
    expect(r('Veteran status', { fieldType: 'select', options: ['Yes', 'No', 'Prefer not to say'] }, p).answer).toBe('Prefer not to say');
  });
  it('never uses profile.eeo when not opted in', () => {
    const p = { ...profile, eeoOptIn: false, eeo: { gender: 'Female' } };
    expect(r('Gender', { fieldType: 'select', options: gender }, p).answer).toBe('Decline to self-identify');
  });
});

describe('QA bank', () => {
  const qa = [
    { question: 'Why do you want to work at Acme?', answer: 'I love the mission.' },
    { question: 'Preferred programming language', answer: 'TypeScript' },
  ];
  it('exact normalized match', () => {
    const res = r('Why do you want to work at Acme? *', { fieldType: 'textarea' }, profile, qa);
    expect(res).toMatchObject({ answer: 'I love the mission.', source: 'qa', confidence: 0.9 });
  });
  it('fuzzy match at Jaccard >= 0.8', () => {
    const res = r('Why do you want to work at Acme Corp?', { fieldType: 'textarea' }, profile, qa);
    // 7 shared / 8 union = 0.875
    expect(res.answer).toBe('I love the mission.');
    expect(res.confidence).toBeLessThan(0.9);
  });
  it('rejects low-overlap questions', () => {
    expect(r('Why do you want to work here?', { fieldType: 'textarea' }, profile, qa).answer).toBeNull();
  });
  it('validates QA answer against options', () => {
    expect(r('Preferred programming language', { fieldType: 'select', options: ['Python', 'TypeScript'] }, profile, qa).answer).toBe('TypeScript');
    expect(r('Preferred programming language', { fieldType: 'select', options: ['Python', 'Go'] }, profile, qa).answer).toBeNull();
  });
  it('picks the best-scoring entry', () => {
    const res = r('Preferred programming language', {}, profile, [
      { question: 'Preferred programming language today', answer: 'Go' },
      { question: 'Preferred programming language', answer: 'Rust' },
    ]);
    expect(res.answer).toBe('Rust');
  });
  it('profile beats QA for the same question', () => {
    expect(r('First name', {}, profile, [{ question: 'First name', answer: 'Other' }]).answer).toBe('Asha');
  });
  it('QA covers a recognised question the profile cannot answer', () => {
    const res = r('Salary expectations', {}, { ...profile, salaryExpectation: null }, [{ question: 'Salary expectations', answer: '$150k' }]);
    expect(res).toMatchObject({ answer: '$150k', source: 'qa' });
  });
  it('ignores empty QA answers and file fields', () => {
    expect(r('Preferred programming language', {}, profile, [{ question: 'Preferred programming language', answer: '  ' }]).answer).toBeNull();
    expect(r('Preferred programming language', { fieldType: 'file' }, profile, qa).answer).toBeNull();
  });
  it('returns a null result shape when nothing matches', () => {
    expect(r('Favourite colour?')).toEqual({ answer: null, source: null, confidence: 0 });
  });
});

describe('signing / agreement fields are never auto-answered', () => {
  const profile: any = { firstName: 'Priya', lastName: 'Kapoor', email: 'a@b.c', extra: { acknowledgePrivacyNotices: true } };
  const qa = [{ question: 'Please Review the NDA and indicate your agreement by typing your full name below', answer: 'Priya Kapoor' }];
  it.each([
    'Please Review the NDA and indicate your agreement by typing your full name below',
    'Electronic signature',
    'By typing your full name you certify the information above is accurate',
    'I agree to the terms of the Non-Disclosure Agreement',
    'Type your legal name as your signature',
  ])('%s', (label) => {
    expect(resolveAnswer({ key: 'q', label, fieldType: 'text', required: true }, profile, qa).answer).toBeNull();
  });
  it('still answers factual agreement questions and plain name fields', () => {
    expect(resolveAnswer({ key: 'first_name', label: 'First Name', fieldType: 'text', required: true }, profile, []).answer).toBe('Priya');
    const nc = resolveAnswer(
      { key: 'q', label: 'Are you currently subject to a non-compete or non-solicitation agreement with your current employer?', fieldType: 'select', required: true, options: ['Yes', 'No'] },
      profile,
      [{ question: 'Are you currently subject to a non-compete or non-solicitation agreement with your current employer?', answer: 'No' }],
    );
    expect(nc.answer).toBe('No');
  });
});
