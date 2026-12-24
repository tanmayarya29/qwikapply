import { describe, expect, it } from 'vitest';
import { answerPersonal, canSettle, mayUse, type PersonalContext, type PersonalField, type SavedPersonal } from './personal-answers';

const ALL = { eligibility: true, legal: true, traits: true, privacyNotices: true, surveyConsent: true };
const saved: SavedPersonal = {
  work: { india: { authorized: true, sponsorship: false }, germany: { authorized: false, sponsorship: true } },
  elsewhere: { authorized: false, sponsorship: true },
  facts: { over18: true, restrictedCountry: false, boundByAgreement: false, publicOfficial: false, recording: true },
  traits: { gender: 'woman', race: 'south asian', hispanic: 'no', veteran: 'no', disability: 'decline' },
};
const q = (label: string, options: string[] = ['Yes', 'No'], over: Partial<PersonalField> = {}): PersonalField => ({
  key: 'question_1', label, options: options.length ? options : undefined, fieldType: options.length ? 'select' : 'text', required: true, ...over,
});
const ctx = (over: Partial<PersonalContext> = {}): PersonalContext => ({ saved, use: ALL, jobLocation: 'Bengaluru, India', homeCountry: 'India', ...over });
const ask = (f: PersonalField, over: Partial<PersonalContext> = {}) => answerPersonal(f, ctx(over));
const abroad = { jobLocation: 'Dublin, Ireland' };

describe('work permit and sponsorship', () => {
  it.each([
    ['Will you now or in the future require employment sponsorship?', 'No', 'Yes'],
    ["Will you require Elastic's sponsorship to continue or extend your work authorization status?", 'No', 'Yes'],
    ['Are you authorized to work in the location(s) you selected?', 'Yes', 'No'],
    ['Will you require Stripe to sponsor you for a work permit now or in the future?', 'No', 'Yes'],
    ['Are you authorized to work in the country for which you applied?', 'Yes', 'No'],
    ['Are you legally authorized to work without sponsorship?', 'Yes', 'No'],
  ])('%s', (label, home, away) => {
    expect(ask(q(label))).toBe(home);
    expect(ask(q(label), abroad)).toBe(away);
  });

  it('uses the country the question names, not the job’s', () => {
    expect(ask(q('Are you legally authorized to work in Germany?'))).toBe('No');
    expect(ask(q('Are you legally authorized to work in the United States?'))).toBe('No');
    expect(ask(q('Are you legally authorized to work in India?'), abroad)).toBe('Yes');
    expect(ask(q('Will you require sponsorship for a visa to remain in your current location?', ['No', 'H-1B', 'Other']), abroad)).toBe('No');
  });

  it('asks when the country is unclear or the user has not answered for it', () => {
    expect(ask(q('Are you authorized to work in the EU?'))).toBeNull();
    expect(ask(q('Are you authorized to work in Ruritania?'))).toBeNull();
    expect(ask(q('Are you authorized to work in the US or Canada?'))).toBeNull();
    expect(ask(q('Are you authorized to work in the job location?'), { jobLocation: 'Remote' })).toBeNull();
    expect(ask(q('Are you authorized to work in the job location?'), { jobLocation: 'London or Berlin' })).toBeNull();
    expect(ask(q('Are you authorized to work in Spain?'), { saved: { work: saved.work } })).toBeNull();
  });

  it('asks when the question wants more than a yes or no, or asks two things', () => {
    expect(ask(q('If yes, what type of visa sponsorship do you require?', []))).toBeNull();
    expect(ask(q('Are you authorized to work here, and will you require sponsorship?'))).toBeNull();
    expect(ask(q('What is your citizenship?', []))).toBeNull();
    expect(ask(q('Will you require sponsorship?', ['Yes, now', 'Yes, later', 'No']), abroad)).toBeNull();
    expect(ask(q('I am not authorized to work in India', ['Yes', 'No']))).toBeNull();
  });

  it('lists the countries where the user may work freely', () => {
    expect(ask(q('In what countries do you have the unrestricted right to work?', []))).toBe('India');
  });

  it('treats a list of residence permits as a work permit question and leaves it to the user', () => {
    const f = q('Please select all that apply', ['US citizen', 'Green card holder', 'Refugee', 'None']);
    expect(mayUse(f, ALL)).toBe(true);
    expect(ask(f)).toBeNull();
  });
});

describe('legal facts', () => {
  it.each([
    ['Are you currently located in Belarus, Cuba, Iran, North Korea, Syria or Russia?', 'No'],
    ['Is your most recent country of citizenship one of Cuba, Iran, North Korea, Syria?', 'No'],
    ['Are you subject to any employment agreements or post-employment restrictions?', 'No'],
    ['Do you have a non-compete or non-solicitation agreement?', 'No'],
    ['Are you at least 18 years old?', 'Yes'],
    ['Are you a current or recent government official?', 'No'],
    ['Do you consent to BrightHire recording your interviews?', 'Yes'],
  ])('%s', (label, answer) => expect(ask(q(label))).toBe(answer));

  it('asks when the user’s wide answer was yes, because the form’s question may be narrower', () => {
    expect(ask(q('Do you have a non-compete agreement?'), { saved: { facts: { boundByAgreement: true } } })).toBeNull();
  });
  it('never guesses a question it has no answer for', () => {
    expect(ask(q('Have you ever been convicted of a felony?'))).toBeNull();
    expect(ask(q('I confirm I am not subject to a non-compete'))).toBeNull();
  });
});

describe('personal questions', () => {
  it('picks the form’s own words', () => {
    expect(ask(q('Gender', ['Male', 'Female', 'Decline To Self Identify']))).toBe('Female');
    expect(ask(q('How would you describe your gender?', ['Man', 'Woman', 'Non-binary', 'Prefer not to say']))).toBe('Woman');
    expect(ask(q('Race', ['Asian', 'White', 'Decline To Self Identify']))).toBe('Asian');
    expect(ask(q('Race/Ethnicity', ['East Asian', 'South Asian', 'White']))).toBe('South Asian');
    expect(ask(q('Are you Hispanic/Latino?', ['Yes', 'No', 'Decline To Self Identify']))).toBe('No');
    expect(ask(q('Veteran Status', ['I am not a protected veteran', 'I identify as one or more of the classifications of a protected veteran', "I don't wish to answer"]))).toBe('I am not a protected veteran');
  });
  it('declines only where the form has exactly one way to', () => {
    expect(ask(q('Disability Status', ['Yes, I have a disability', 'No, I do not have a disability', 'I do not want to answer']))).toBe('I do not want to answer');
    expect(ask(q('Disability Status', ['Yes', 'No']))).toBeNull();
  });
  it('asks when no option is plainly the user’s', () => {
    expect(ask(q('Race', ['East Asian', 'Southeast Asian', 'White']))).toBeNull();
    expect(ask(q('Gender and race', ['Male', 'Female']))).toBeNull();
  });
});

describe('privacy notices', () => {
  it('agrees to a privacy notice', () => {
    expect(ask(q('I acknowledge the candidate privacy notice', ['I acknowledge']))).toBe('I acknowledge');
    expect(ask(q('Please read our Privacy Policy', ['Yes, I agree', 'No']))).toBe('Yes, I agree');
    expect(ask(q('I have read the privacy notice', [], { fieldType: 'checkbox' }))).toBe('true');
  });
  it('ticks the survey box only when the user allowed exactly that', () => {
    const box = q('By checking this box, I consent to Example Corp collecting, storing, and processing my responses to the demographic data surveys above.*', [], { fieldType: 'checkbox' });
    expect(ask(box)).toBe('true');
    expect(ask(box, { use: { ...ALL, surveyConsent: false } })).toBeNull();
    expect(canSettle(box.label, { ...ALL, surveyConsent: false })).toBe(false);
  });
  it('never agrees to anything more', () => {
    expect(ask(q('Privacy notice and arbitration agreement', ['Confirmed']))).toBeNull();
    expect(ask(q('Privacy notice', ['Confirmed'], { description: 'By confirming you accept the arbitration agreement.' }))).toBeNull();
    expect(ask(q('Candidate AI Usage Attestation', ['I agree']))).toBeNull();
    expect(ask(q('I agree to the terms and conditions', ['I agree']))).toBeNull();
    expect(ask(q('May we retain your personal data for future opportunities?', ['Yes', 'No']))).toBeNull();
    expect(ask(q('Type your full name to agree to the NDA', []))).toBeNull();
    expect(ask(q('Privacy notice', ['I agree'], { signature: true }))).toBeNull();
  });
});

describe('permission and exact answers', () => {
  it('uses nothing the user has not allowed', () => {
    const none = { use: { eligibility: false, legal: false, traits: false, privacyNotices: false, surveyConsent: false } };
    expect(ask(q('Will you require sponsorship?'), none)).toBeNull();
    expect(ask(q('Gender', ['Male', 'Female']), none)).toBeNull();
    expect(ask(q('Privacy notice', ['I agree']), none)).toBeNull();
    expect(ask(q('Are you located in Cuba, Iran or Syria?'), { use: { ...ALL, legal: false } })).toBeNull();
  });
  it('reuses the exact answer, for work permits only in the same country', () => {
    const own = { saved: { exact: [{ question: 'What is your visa status?', country: 'ireland', answer: 'None yet' }, { question: 'Have you ever been convicted of a felony?', country: null, answer: 'No' }] } };
    expect(ask(q('What is your visa status?', []), { ...own, ...abroad })).toBe('None yet');
    expect(ask(q('What is your visa status?', []), own)).toBeNull();
    expect(ask(q('Have you ever been convicted of a felony?'), own)).toBe('No');
  });
  it('knows which waiting questions can be settled in the app', () => {
    expect(canSettle('Will you require sponsorship?', ALL)).toBe(true);
    expect(canSettle('Candidate privacy notice', ALL)).toBe(true);
    expect(canSettle('Privacy notice and arbitration agreement', ALL)).toBe(false);
    expect(canSettle('Type your full name to agree to the NDA', ALL)).toBe(false);
    expect(canSettle('Will you require sponsorship?', { ...ALL, eligibility: false })).toBe(false);
  });
});
