import { describe, expect, it } from 'vitest';
import { resolveAnswer, withPayPlace, type ResolverField, type ResolverProfile } from './answer-resolver';

const profile = { country: 'India', city: 'Bengaluru', salaryExpectation: 4000000, salaryCurrency: 'INR', salaryPeriod: 'year' } as ResolverProfile;
const london = { jobLocation: 'London, UK' };
const f = (label = 'What are your salary expectations?', o: Partial<ResolverField> = {}): ResolverField => ({ key: 'pay', label, fieldType: 'text', required: true, ...o });
const asked = withPayPlace(f(), london, 'India').label;

describe('pay on a job abroad', () => {
  it('asks in the currency of the job’s country', () => {
    expect(asked).toBe('What are your salary expectations? (job in United Kingdom: amount in GBP)');
    expect(withPayPlace(f(), { jobLocation: 'Berlin, Germany; Paris, France' }, 'India').label).toContain('amount in EUR');
    expect(withPayPlace(f(), { jobLocation: 'London, UK; New York, USA' }, 'India').label).toContain('say the currency');
  });

  it('leaves jobs at home, unknown places and other questions as they are', () => {
    for (const job of [{ jobLocation: 'Pune, India' }, { jobLocation: 'Remote' }, {}]) expect(withPayPlace(f(), job, 'India')).toEqual(f());
    expect(withPayPlace(f('Why us?'), london, 'India').label).toBe('Why us?');
    const again = withPayPlace(f(asked), london, 'India');
    expect(again.label).toBe(asked);
  });

  it('never uses the rupee figure or a figure without a country', () => {
    expect(resolveAnswer(f(), profile, [], london).answer).toBeNull();
    expect(resolveAnswer(f(), profile, [{ question: 'What are your salary expectations?', answer: '4000000' }], london).answer).toBeNull();
    expect(resolveAnswer(f(), profile, [], { jobLocation: 'Pune, India' }).answer).toBe('4000000 INR');
  });

  it('uses the answer given for that country, with its currency, and nowhere else', () => {
    const qa = [{ question: asked, answer: '95,000' }];
    expect(resolveAnswer(f(), profile, qa, london).answer).toBe('95,000 GBP');
    expect(resolveAnswer(f(), profile, [{ question: asked, answer: '£95,000' }], london).answer).toBe('£95,000');
    expect(resolveAnswer(f(undefined, { fieldType: 'number' }), profile, [{ question: asked, answer: '95000' }], london).answer).toBe('95000');
    expect(resolveAnswer(f(), profile, qa, { jobLocation: 'Austin, United States' }).answer).toBeNull();
    expect(resolveAnswer(f(), { ...profile, salaryExpectation: null }, qa, { jobLocation: 'Pune, India' }).answer).toBeNull();
  });
});
