import { describe, expect, it } from 'vitest';
import { changedAnswers } from './personal-answers-form';

const said = (over: object = {}) => ({ work: [{ country: 'India', authorized: true, sponsorship: false }], elsewhere: { authorized: false, sponsorship: true }, facts: { over18: true }, ...over });

describe('changedAnswers', () => {
  it('names each answer that now says the opposite', () => {
    expect(changedAnswers(said(), said({ elsewhere: { authorized: true, sponsorship: true } }))).toEqual(['Allowed to work in every other country: no before, yes now.']);
  });
  it('is silent about new answers and unchanged ones, whatever the country’s spelling', () => {
    expect(changedAnswers(said({ work: [{ country: 'india', authorized: true, sponsorship: false }] }), said())).toEqual([]);
    expect(changedAnswers({ work: [], elsewhere: null, facts: {} }, said())).toEqual([]);
  });
});
