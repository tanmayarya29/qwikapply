import { describe, expect, it } from 'vitest';
import type { ApplyField } from '../ats/ats.types';
import { resolveFields, toPersonalQuestion } from '../automation/field-values';
import { NO_USE, type PersonalContext } from './personal-answers';
import { LONGEST_READ } from './agreements';
import { canAskTerms, termsId } from './terms';

const AI_RULE = 'Our AI policy: you may use AI to prepare, but not during live interviews or take-home tests unless we say so. We ask every candidate to follow this policy so that everyone is compared on the same work, and we may ask how you worked. Do you agree to the terms of this policy?';
const field = (over: Partial<ApplyField> = {}): ApplyField => ({ key: 'q1', label: AI_RULE, fieldType: 'select', required: true, options: ['Yes, I agree', 'No'].map((label) => ({ label, value: label })), ...over }) as ApplyField;
const NDA = field({ key: 'q2', label: 'I agree to the terms of the Non-Disclosure Agreement', fieldType: 'checkbox', options: undefined, meta: { descriptionHtml: '<p>Read the <a href="https://example.com/nda">agreement</a>.</p>' } } as Partial<ApplyField>);
const ctx = (over: Partial<PersonalContext> = {}): PersonalContext => ({ saved: {}, use: { ...NO_USE, askTerms: true, handsFree: false }, company: 'Acme', ...over }) as PersonalContext;
const said = (f: ApplyField, company: string, agreed: boolean) => {
  const description = f.meta?.descriptionHtml ? 'Read the agreement.' : undefined;
  return { terms: [{ id: termsId(company, { label: f.label, description }), company, question: f.label, agreed, at: '2026-12-26' }] };
};
const run = (f: ApplyField, c: PersonalContext) => resolveFields([f], {} as never, [], null, undefined, c);

describe('an employer’s terms in the Inbox', () => {
  it('waits on the employer’s page unless the user turned it on', () => {
    for (const f of [field(), NDA]) {
      expect(run(f, ctx({ use: NO_USE })).userOnly).toHaveLength(1);
      expect(run(f, ctx()).personal).toHaveLength(1);
    }
  });

  it('asks with two plain choices, and says whether a no ends the application', () => {
    expect(toPersonalQuestion(field(), ctx())).toMatchObject({ fieldType: 'radio', options: ['I agree', 'I don’t agree'], personal: true, terms: { company: 'Acme', refusable: true } });
    expect(toPersonalQuestion(NDA, ctx()).terms?.refusable).toBe(false);
  });

  it('passes on exactly what the user said', () => {
    expect(run(field(), ctx({ saved: said(field(), 'Acme', true) })).values[0].value).toBe('Yes, I agree');
    expect(run(field(), ctx({ saved: said(field(), 'Acme', false) })).values[0].value).toBe('No');
    expect(run(NDA, ctx({ saved: said(NDA, 'Acme', false) })).values).toHaveLength(0);
  });

  it('asks again for another company, for changed words, and once the switch is off', () => {
    const saved = said(field(), 'Acme', true);
    expect(run(field(), ctx({ saved, company: 'Globex' })).personal).toHaveLength(1);
    expect(run(field({ label: `${AI_RULE} You also agree to arbitration.` }), ctx({ saved })).personal).toHaveLength(1);
    expect(run(field(), ctx({ saved, use: NO_USE })).userOnly).toHaveLength(1);
  });

  it('leaves typed signatures, text it cannot show in full, and "I did this alone" on the employer’s page', () => {
    const f = { label: AI_RULE, fieldType: 'checkbox' as const };
    expect(canAskTerms(f)).toBe(true);
    expect(canAskTerms({ ...f, signature: true })).toBe(false);
    expect(canAskTerms({ ...f, fieldType: 'text' })).toBe(false);
    expect(canAskTerms({ ...f, description: 'x'.repeat(LONGEST_READ) })).toBe(false);
    expect(canAskTerms({ ...f, label: 'I, the undersigned, agree to the terms and personally completed this application' })).toBe(false);
    expect(canAskTerms({ ...f, label: 'During this application process I agree to use only my own words, and that the use of AI will disqualify my application.' })).toBe(false);
    expect(canAskTerms({ ...f, label: 'I agree to the arbitration agreement' })).toBe(false);
  });
});
