import { describe, expect, it } from 'vitest';
import { toRemote, toVisa } from './who-can-apply';

const job = (over: any = {}) => ({
  sponsorship: null, sponsorshipQuote: null, remote: false, countries: ['united kingdom'],
  company: { sponsorRecords: [{ country: 'united kingdom', employer: 'Monzo Bank Ltd' }] }, ...over,
});

describe('toVisa', () => {
  it('calls a listed employer likely, with the list and the name on it', () => {
    expect(toVisa(job(), ['india'])).toMatchObject({ status: 'likely', quote: null, employer: 'Monzo Bank Ltd', source: 'the UK register of licensed sponsors' });
  });
  it('lets the post overrule the list', () => {
    expect(toVisa(job({ sponsorship: 'unlikely', sponsorshipQuote: 'No.' }), ['india'])).toMatchObject({ status: 'unlikely', quote: 'No.', employer: null });
    expect(toVisa(job({ sponsorship: 'offered', sponsorshipQuote: 'Yes.' }), ['india'])).toMatchObject({ status: 'offered', employer: 'Monzo Bank Ltd' });
  });
  it('only counts a list for the job’s own country', () => {
    expect(toVisa(job({ countries: ['germany'] }), ['india'])).toMatchObject({ status: 'unknown', employer: null });
  });
  it('never leaves a job abroad, or in an unnamed country, without an answer', () => {
    expect(toVisa(job({ countries: ['germany'] }), ['india'])?.status).toBe('unknown');
    expect(toVisa(job({ countries: [] }), ['india'])?.status).toBe('no_country');
    expect(toVisa(job({ countries: ['germany'] }), [])).toBeNull();
  });
  it('is silent for jobs at home or open to anyone', () => {
    expect(toVisa(job({ sponsorship: 'offered' }), ['united kingdom'])).toBeNull();
    expect(toVisa(job({ sponsorship: 'offered', countries: ['worldwide'] }), ['india'])).toBeNull();
  });
});

describe('toRemote', () => {
  const remote = (countries: string[], home = ['india']) => toRemote(job({ remote: true, countries }), home);
  it('says open only when the post says so', () => {
    expect(remote(['india', 'singapore'])).toEqual({ openToYou: true, places: ['India', 'Singapore'] });
    expect(remote(['worldwide'], [])).toEqual({ openToYou: true, places: ['Worldwide'] });
    expect(remote(['united states'])).toEqual({ openToYou: false, places: ['United States'] });
    expect(remote([])).toEqual({ openToYou: null, places: [] });
    expect(remote(['india'], [])).toMatchObject({ openToYou: null });
    expect(toRemote(job(), ['india'])).toBeNull();
  });
});
