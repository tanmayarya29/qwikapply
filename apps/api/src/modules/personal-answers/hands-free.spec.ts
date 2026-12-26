import { describe, expect, it } from 'vitest';
import type { ApplyField } from '../ats/ats.types';
import { resolveFields } from '../automation/field-values';
import { asksIfAiHelped, decideTerms, signingDate, wantsNoAi } from './hands-free';
import { NO_USE, inEffect, type PersonalContext } from './personal-answers';
import { termsId } from './terms';

const NOW = new Date('2026-12-26T08:00:00Z');
const f = (label: string, options?: string[], description?: string, fieldType = options ? 'select' : 'checkbox') => ({ key: 'q', label, fieldType, options, description });
const decide = (...a: Parameters<typeof f>) => decideTerms(f(...a), 'Ada Lovelace', NOW);

describe('terms the app settles by itself', () => {
  it('agrees to notices, policies and rules for interviews', () => {
    expect(decide('Stay Connected | Please add us to your safe sender list', ['I understand that next steps will be sent via email'])).toEqual({ do: 'agree', value: 'I understand that next steps will be sent via email' });
    expect(decide('AI Policy for Interviewers', ['Yes', 'No'], 'Please do not use any AI tools during any part of the interview process. Please indicate “Yes” if you have read and agree.')).toEqual({ do: 'agree', value: 'Yes' });
    expect(decide('I consent to keep my personal data for future roles', ['I’ve read the policy and I agree', 'I do not agree'])).toEqual({ do: 'agree', value: 'I’ve read the policy and I agree' });
    expect(decide('I agree to the candidate terms and conditions')).toEqual({ do: 'agree', value: 'true' });
    expect(decide('Candidate AI Usage Attestation: I agree', ['I agree'], 'By submitting this application, I agree that AI tools are prohibited during the interview process. All materials I submit during the interview process represent my own original work, completed without the use of AI Tools.')).toEqual({ do: 'agree', value: 'I agree' });
  });

  it('skips a job whose terms last or cost', () => {
    for (const text of ['I agree to the Arbitration Agreement', 'I accept the terms of the Non-Disclosure Agreement', 'I agree to a non-compete of 12 months', 'I agree that I assign all rights and title in my work', 'I agree that I must pay a refundable deposit', 'I certify this and release the Employer from any liability']) {
      expect(decide(text), text).toEqual({ do: 'skip', why: 'terms_binding' });
    }
  });

  it('never says the application was made alone or without AI', () => {
    for (const text of [
      'During this application process I agree to use only my own words. The use of AI will disqualify my application.',
      'I affirm that all materials I submit throughout my application and candidacy will reflect my own work and experience. I agree',
      'I certify that I, the undersigned applicant, have personally completed this application.',
      'I confirm that I did not use AI in my application',
    ]) expect(decide(text), text).toEqual({ do: 'skip', why: 'terms_untrue' });
  });

  it('signs with the user’s name, and the date where it is asked', () => {
    expect(decide('I certify that the facts above are true', undefined, 'Please enter your full name to sign.', 'text')).toEqual({ do: 'sign', value: 'Ada Lovelace' });
    expect(decide('I certify that the facts above are true', undefined, 'Please enter your full name and today’s date to signify your electronic signature.', 'text')).toEqual({ do: 'sign', value: 'Ada Lovelace, 26 December 2026' });
    expect(decideTerms(f('Signature', undefined, undefined, 'text'), '', NOW)).toBeNull();
    expect(signingDate({ label: 'Today’s date', fieldType: 'date' }, false, NOW)).toBe('2026-12-26');
    expect(signingDate({ label: 'Date', fieldType: 'text' }, false, NOW)).toBeNull();
    expect(signingDate({ label: 'Start date', fieldType: 'date' }, true, NOW)).toBeNull();
  });

  it('leaves facts and choices of the user’s own to them', () => {
    expect(decide('I acknowledge that no relatives of mine work here', ['True', 'False'])).toBeNull();
    expect(decide('I agree to travel up to 50%', ['Yes', 'No'])).toBeNull();
    expect(decide('Do you consent to our interviews being recorded?', ['Yes', 'No'])).toBeNull();
  });

  it('knows when a question asks about help from AI', () => {
    expect(asksIfAiHelped('Did you use AI to prepare this application?')).toBe(true);
    expect(asksIfAiHelped('Have you built AI products?')).toBe(false);
    expect(wantsNoAi('Why us?', 'Please answer without using ChatGPT or other AI.')).toBe(true);
    expect(wantsNoAi('Describe the last code you personally wrote')).toBe(false);
  });
});

const field = (over: Partial<ApplyField>): ApplyField => ({ key: 'q1', label: 'I agree to the candidate terms and conditions', fieldType: 'checkbox', required: true, ...over }) as ApplyField;
const ctx = (over: Partial<PersonalContext> = {}): PersonalContext => ({ saved: {}, use: inEffect({ ...NO_USE, handsFree: true }), company: 'Acme', signAs: 'Ada Lovelace', ...over });
const run = (fields: ApplyField[], c = ctx()) => resolveFields(fields, {} as never, [], null, undefined, c);

describe('filling a form with it on', () => {
  it('records what was agreed and signed, with the text', () => {
    const r = run([field({ meta: { descriptionHtml: '<p>Be kind.</p>' } }), field({ key: 's', label: 'Signature', fieldType: 'text' }), field({ key: 'd', label: 'Date', fieldType: 'text' })]);
    expect(r.agreed).toEqual({ q1: { by: 'agreed', value: 'Ticked', text: 'Be kind.' }, s: { by: 'signed', value: 'Ada Lovelace' } });
    expect(r.values.map((v) => v.key)).toEqual(['q1', 's', 'd']);
    expect(r.userOnly).toHaveLength(0);
  });

  it('stops for good on terms that bind, reading all of a long text', () => {
    const long = field({ meta: { descriptionHtml: `<p>${'We respect you. '.repeat(400)}</p><p>You agree to binding arbitration.</p>` } });
    expect(run([long]).skip?.why).toBe('terms_binding');
  });

  it('keeps to a no the user gave to this text, and does nothing while it is off', () => {
    const said = { terms: [{ id: termsId('Acme', { label: field({}).label }), company: 'Acme', question: '', agreed: false, at: '' }] };
    expect(run([field({})], ctx({ saved: said })).values).toHaveLength(0);
    expect(run([field({})], ctx({ use: NO_USE })).userOnly).toHaveLength(1);
  });

  it('says yes when asked whether AI helped', () => {
    const r = run([field({ label: 'Did you use AI to prepare this application?', fieldType: 'radio', options: ['Yes', 'No'].map((label) => ({ label, value: label })) })]);
    expect(r.values).toEqual([{ key: 'q1', value: 'Yes' }]);
  });
});
