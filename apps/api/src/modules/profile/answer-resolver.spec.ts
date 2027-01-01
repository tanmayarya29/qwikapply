import { describe, it, expect } from 'vitest';
import { normalizeQuestion, questionSimilarity, resolveAnswer, ResolverField, ResolverProfile } from './answer-resolver';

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
  willingToRelocate: false,
  salaryExpectation: 120000,
  salaryCurrency: 'USD',
  salaryPeriod: 'year',
  noticePeriodDays: 30,
  earliestStartDate: new Date('2099-01-15T00:00:00Z'),
  yearsExperience: 6,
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

describe('relocation', () => {
  it('answers from the profile', () => {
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
  it('gives a bare number where the form shows one as its example', () => {
    expect(r('Please enter your notice period in days').answer).toBe('30');
    expect(r('Please enter your notice period in days', {}, { ...profile, noticePeriodDays: 0 }).answer).toBe('0');
    const inr = { ...profile, salaryExpectation: 4_000_000, salaryCurrency: 'INR', salaryPeriod: 'year' };
    expect(r('Expected yearly salary (CTC) in INR, as a full amount. Example: 350000', {}, inr).answer).toBe('4000000');
    expect(r('Expected yearly salary in INR', {}, inr).answer).toBe('4000000 INR');
  });
  it('notice period', () => {
    expect(r('Notice period').answer).toBe('30 days');
    expect(r('Notice period', {}, { ...profile, noticePeriodDays: 0 }).answer).toBe('Immediately');
    expect(r('Notice period (days)', { fieldType: 'number' }).answer).toBe('30');
    const digitsOnly = { ...profile, extra: { noticePeriodDigitsOnly: true } };
    expect(r('What is your notice period?', {}, digitsOnly).answer).toBe('30');
    expect(r('What is your notice period?', {}, { ...digitsOnly, noticePeriodDays: 0 }).answer).toBe('0');
    expect(r('What is your notice period?', { fieldType: 'select', options: ['Immediate', '0-30 Days', '31-60 Days'] }, digitsOnly).answer).toBe('0-30 Days');
  });
  it('breaks contiguous salary bracket boundary ties using half-open [lo, hi)', () => {
    const inrProfile = { ...profile, salaryCurrency: 'INR', salaryExpectation: 4_000_000 };
    expect(r('What are your fixed salary expectations?', {
      fieldType: 'select',
      options: ['3,000,000 - 4,000,000 INR', '4,000,000 - 5,000,000 INR'],
    }, inrProfile).answer).toBe('4,000,000 - 5,000,000 INR');
  });
  it('supports optional extra.currentSalary and INR->LPA conversion from QA bank', () => {
    const inrProfile = { ...profile, salaryCurrency: 'INR', salaryExpectation: 4_000_000, extra: { currentSalary: 3_500_000 } };
    expect(r('What is your current CTC/ last drawn CTC?', {}, inrProfile).answer).toBe('3500000 INR');
    expect(r('What is your current CTC (LPA)?', { fieldType: 'number' }, inrProfile).answer).toBe('35');
    // Without extra.currentSalary, falls back to QA bank and converts unmarked INR using profile currency.
    const noCurrent = { ...profile, salaryCurrency: 'INR', salaryExpectation: 4_000_000 };
    expect(r('What is your current CTC (in LPA)?', { fieldType: 'number' }, noCurrent, [
      { question: 'What is your current CTC/ last drawn CTC?', answer: '3500000' },
    ]).answer).toBe('35');
  });
  it('separates current base/fixed from total CTC and skips component/breakdown fields', () => {
    const p = { ...profile, salaryCurrency: 'INR', salaryExpectation: 4_000_000, extra: { currentSalary: 3_800_000, currentBaseSalary: 2_000_000 } };
    expect(r('What is your current CTC?', {}, p).answer).toBe('3800000 INR');
    expect(r('Current Compensation (Fixed + variable)', {}, p).answer).toBe('3800000 INR');
    expect(r('What is your current fixed annual CTC (in INR)?', {}, p).answer).toBe('2000000 INR');
    expect(r('Current fixed salary (LPA)', { fieldType: 'number' }, p).answer).toBe('20');
    expect(r('What is your current Compensation (Base, Bonus, RSU)?', {}, p).answer).toBeNull();
  });
  it('start date as ISO', () => {
    expect(r('Earliest start date', { fieldType: 'date' }).answer).toBe('2099-01-15');
    expect(r('When can you start?').answer).toBe('2099-01-15');
    expect(r('Start date', {}, { ...profile, earliestStartDate: null }).answer).toBeNull();
  });
  it('"how did you hear" is never answered', () => {
    expect(r('How did you hear about us?').answer).toBeNull();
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

describe('questions only the user may answer', () => {
  const labels = [
    'Are you legally authorized to work in the United States?',
    'Will you now or in the future require visa sponsorship?',
    'Gender',
    'Preferred pronouns',
    'What is your race/ethnicity?',
    'Veteran status',
    'Do you have a disability?',
    'Have you ever been convicted of a crime?',
    'Are you currently subject to a non-compete agreement?',
    'I acknowledge the Privacy Notice',
    'I agree to the terms of the Non-Disclosure Agreement',
    'Electronic signature',
    'By typing your full name you certify the information above is accurate',
    'Please Review the NDA and indicate your agreement by typing your full name below',
  ];
  it.each(labels)('%s: never answered, even with a saved answer', (label) => {
    const none = { answer: null, source: null, confidence: 0 };
    expect(r(label, {}, profile, [{ question: label, answer: 'Yes' }])).toEqual(none);
    expect(r(label, { fieldType: 'radio', options: ['Yes', 'No', 'Prefer not to say'] }, profile, [{ question: label, answer: 'Yes' }])).toEqual(none);
  });
  it('is recognised by the field name when the label says nothing', () => {
    expect(r('', { key: 'visaSponsorship' }, profile, [{ question: 'visa sponsorship', answer: 'No' }]).answer).toBeNull();
  });
  it('leaves traps, human checks and one-time codes alone', () => {
    expect(r('Enter the verification code we sent to your email address').answer).toBeNull();
  });
  it('only uses total experience fallback for experience questions, never residence or age', () => {
    const withTotal = { ...profile, yearsExperience: 4, extra: { useTotalExperienceForSkills: true } };
    expect(r('How many years of work experience do you have with Dynatrace?', {}, withTotal).answer).toBe('4');
    expect(r('How many years have you lived in India?', {}, withTotal).answer).toBeNull();
    expect(r('How many years of gap do you have?', {}, withTotal).answer).toBeNull();
  });
  it('auto-answers stuck Inbox patterns safely (join timing, legal name with passport hint, immediate-only follow-up, optional state)', () => {
    expect(r('When can you join?', { fieldType: 'radio', options: ['Immediately', 'Within 1 month', 'Within 2 months', 'More than 2 months'] }, { ...profile, noticePeriodDays: 30 }).answer).toBe('Within 1 month');
    expect(r('Please provide your full legal name as it appears on your passport . Include your first, middle (if any), and last name with no abbreviations.').answer).toBe('Asha Rao');
    expect(r('Passport number').answer).toBeNull();
    expect(r('If available immediately, what was your last working day in the previous organisation?', { fieldType: 'text' }, { ...profile, noticePeriodDays: 30 }).answer).toBe('Not applicable');
    expect(r('If available immediately, what was your last working day in the previous organisation?', { fieldType: 'text' }, { ...profile, noticePeriodDays: 0 }).answer).toBeNull();
    expect(r('State of Residence', { fieldType: 'text' }, { ...profile, extra: { state: 'Karnataka' } }).answer).toBe('Karnataka');
    expect(r('State of Residence', { fieldType: 'text' }, profile).answer).toBeNull();
  });
  it.each([
    ['How many years of professional experience do you have with Java?', 'How many years of professional experience do you have with Python?'],
    ['Are you willing to relocate to Berlin for this role?', 'Are you willing to relocate to Dubai for this role?'],
    ['Are you comfortable commuting to our Pune office 3 days every week?', 'Are you comfortable commuting to our Pune office five days every week?'],
    ['Describe a time you led a project with authority', 'Describe a time you led a project without authority'],
  ])('never gives the answer to "%s" to "%s"', (a, b) => {
    expect(questionSimilarity(a, b)).toBe(0);
    expect(resolveAnswer(f(b), {}, [{ question: a, answer: 'My answer to the first one only' }]).answer).toBeNull();
  });
  it('does not put the user’s name where an employer’s goes', () => {
    const me = { firstName: 'Asha', lastName: 'Rao' };
    for (const l of ['Legal name of your current employer', 'Full legal name of the company']) expect(resolveAnswer(f(l), me, []).answer).toBeNull();
    expect(resolveAnswer(f('Full legal name'), me, []).answer).toBe('Asha Rao');
  });
  it('canonicalizes and scores similar company motivation questions without cross-company merges', () => {
    expect(r('Why ExampleCo?', {}, profile, [{ question: 'Why do you want to work at ExampleCo?', answer: 'Strong product focus and great engineering culture.' }]).answer).toBe('Strong product focus and great engineering culture.');
    expect(r('Why OtherCo?', {}, profile, [{ question: 'Why do you want to work at ExampleCo?', answer: 'Strong product focus and great engineering culture.' }]).answer).toBeNull();
  });
});
