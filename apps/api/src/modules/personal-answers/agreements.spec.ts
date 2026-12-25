import { describe, expect, it } from 'vitest';
import { answerPersonal, canSettle, NO_USE } from './personal-answers';
import { agreementAnswer, agreementKind, type AgreementField } from './agreements';

const ALL = { jobContact: true, noAiInterviews: true, truthful: true };
const YN = ['Yes', 'No'];
const q = (label: string, options: string[] = YN, over: Partial<AgreementField> = {}): AgreementField => ({ label, options, fieldType: 'select', ...over });
const contact = (description: string) => q('Data Consent', ['I agree', 'No, I do not agree'], { fieldType: 'radio', description });
const live = 'We ask that you do not use AI tools during live, real-time interviews. Please select ‘Yes’ to agree to refrain from using AI during live interviews.';

describe('job contact', () => {
  it('agrees for up to about two years', () => {
    for (const d of [
      'Do you agree to allow Example to contact you about job opportunities for up to 2 years? Recruiting Privacy Policy',
      'Do you agree to allow Example to contact you about job opportunities for up to 720 days?',
      'Would you like us to keep your application details on file for two years, so that we can consider you for future opportunities?',
    ]) expect(agreementAnswer(contact(d), ALL)).toBe('I agree');
  });
  it('leaves longer or unnamed periods and other channels to the user', () => {
    for (const d of [
      'I agree to allow Example to retain my data for future opportunities for up to 3 years',
      'Do you agree to allow Example to contact you about job opportunities?',
      'May we contact you about job opportunities by SMS for up to 1 year?',
      'May we and our affiliates contact you about job opportunities for 1 year?',
    ]) expect(agreementKind(contact(d))).toBeNull();
    expect(agreementKind(q('May we contact your current employer?'))).toBeNull();
  });
});

it('keeping a resume on file for a year is the job contact promise', () => {
  const f = { label: 'Data Consent', fieldType: 'radio', options: ['I agree', 'No, I do not agree'], description: 'I consent to Acme retaining my resume and contact information on file for 12 months to be considered for future employment opportunities. I can withdraw this consent at any time. Note: The consent period lasts for 1 year' };
  expect(agreementAnswer(f, ALL)).toBe('I agree');
  expect(agreementKind({ ...f, description: f.description.replace('12 months', '5 years') })).toBeNull();
});

describe('no AI in live interviews', () => {
  it('promises exactly that', () => {
    expect(agreementAnswer(q(live), ALL)).toBe('Yes');
    expect(agreementAnswer(q('Are you comfortable completing a live coding interview without AI assistance?'), ALL)).toBe('Yes');
    expect(agreementKind(q('Are you comfortable completing our interview process without AI assistance?'))).toBeNull();
    expect(agreementAnswer(q(live, YN, { fieldType: 'checkbox' }), ALL)).toBe('true');
  });
  it('makes no wider promise', () => {
    expect(agreementKind(q('AI Policy for Interviewers', YN, { description: 'Please do not use any AI tools during any part of the interview process.' }))).toBeNull();
    expect(agreementKind(q(`${live} All materials I submit are my own original work.`))).toBeNull();
    expect(agreementKind(q(`${live} This includes take-home assignments.`))).toBeNull();
    expect(agreementKind(q('I understand that Example may use AI tools in the interview process.', ['Yes']))).toBeNull();
  });
});

describe('true details', () => {
  it('confirms them', () => {
    expect(agreementAnswer(q('I certify that the information provided in this application is true and correct to the best of my knowledge. False statements may result in termination.'), ALL)).toBe('Yes');
    expect(agreementAnswer(q('Please confirm that the information provided is true and complete.'), ALL)).toBe('Yes');
    const long = 'I confirm that the information provided in this application is complete and accurate to the best of my knowledge.';
    expect(agreementAnswer(q('Applicant Acknowledgment', [long], { fieldType: 'multiselect' }), ALL)).toBe(long);
  });
  it('signs and promises nothing more', () => {
    const base = 'I certify that the information provided is true and correct.';
    for (const more of ['I agree to the Applicant Arbitration Agreement.', 'I consent to a background check.', 'I authorize an investigation and release the employer from any liability.', 'I personally completed this application.', 'It reflects my own experience and thinking.'])
      expect(agreementKind(q(`${base} ${more}`))).toBeNull();
    expect(agreementKind(q(base, [], { fieldType: 'text' }))).toBeNull();
    expect(agreementKind(q(base, YN, { description: 'Type your full name as your electronic signature.' }))).toBeNull();
    expect(agreementKind(q(base, YN, { signature: true }))).toBeNull();
    expect(agreementKind(q('Is your team responsible for making sure customer data is accurate?'))).toBeNull();
    expect(agreementKind(q(base, YN, { description: 'x'.repeat(4000) }))).toBeNull();
  });
});

describe('permission', () => {
  const certify = { ...q('I certify that the information provided is true and correct.'), key: 'q1', required: true, fieldType: 'select' as const };
  it('promises only what the user allowed', () => {
    expect(answerPersonal(certify, { saved: {}, use: NO_USE })).toBeNull();
    expect(answerPersonal(certify, { saved: {}, use: { ...NO_USE, jobContact: true, noAiInterviews: true } })).toBeNull();
    expect(answerPersonal(certify, { saved: {}, use: { ...NO_USE, truthful: true } })).toBe('Yes');
  });
  it('tries a waiting application again once the promise is allowed', () => {
    expect(canSettle('Data Consent', NO_USE)).toBe(false);
    expect(canSettle('Data Consent', { ...NO_USE, jobContact: true })).toBe(true);
    expect(canSettle(certify.label, { ...NO_USE, truthful: true })).toBe(true);
  });
});
