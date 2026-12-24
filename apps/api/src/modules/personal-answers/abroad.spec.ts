import { describe, expect, it } from 'vitest';
import { lacksSponsorship } from './abroad';

const saved = { work: { india: { authorized: true, sponsorship: false } }, elsewhere: { authorized: false, sponsorship: true } };
const job = (over = {}) => ({ title: 'Backend Engineer', location: 'Berlin, Germany', description: 'Build APIs.', countries: ['germany'], ...over });

describe('jobs abroad when the user needs a visa sponsor', () => {
  it('leaves a job alone when nothing shows a sponsor', () => {
    expect(lacksSponsorship(job(), saved)).toBe(true);
    expect(lacksSponsorship(job({ countries: [] }), saved)).toBe(true); // saved before countries were read
    expect(lacksSponsorship(job({ sponsorship: 'unlikely', company: { sponsorCountries: ['germany'] } }), saved)).toBe(true);
    expect(lacksSponsorship(job({ company: { sponsorCountries: ['united states'] } }), saved)).toBe(true);
  });
  it('keeps one whose post or official list shows a sponsor', () => {
    expect(lacksSponsorship(job({ sponsorship: 'offered' }), saved)).toBe(false);
    expect(lacksSponsorship(job({ description: 'We offer visa sponsorship for this role.' }), saved)).toBe(false);
    expect(lacksSponsorship(job({ company: { sponsorCountries: ['germany'] } }), saved)).toBe(false);
  });
  it('keeps jobs at home, worldwide or in an unknown place, and says nothing without an answer', () => {
    expect(lacksSponsorship(job({ countries: ['india', 'germany'] }), saved)).toBe(false);
    expect(lacksSponsorship(job({ countries: ['worldwide'] }), saved)).toBe(false);
    expect(lacksSponsorship(job({ countries: [], location: 'Remote' }), saved)).toBe(false);
    expect(lacksSponsorship(job(), {})).toBe(false);
  });
});
