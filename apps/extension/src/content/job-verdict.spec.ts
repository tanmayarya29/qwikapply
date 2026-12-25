import { describe, expect, it } from 'vitest';
import { nextStop, withOpened } from '../shared/linkedin-queue';
import type { LinkedInJobFacts } from '../shared/types';
import { jobVerdict, visaLine } from './job-verdict';

const facts = (o: Partial<LinkedInJobFacts> = {}): LinkedInJobFacts => ({
  profile: { skills: ['python', 'kafka'], roles: ['Backend Engineer'], years: 4 }, home: ['india'], countries: ['united kingdom'], sponsorCountries: [], ...o,
});

describe('visaLine', () => {
  it('says nothing for a job at home, or when the user has no country', () => {
    expect(visaLine(facts({ countries: ['india'] }), 'We sponsor visas.')).toBeNull();
    expect(visaLine(facts({ home: [] }), 'We sponsor visas.')).toBeNull();
  });
  it('goes by the post first, then by the sponsor list, and never turns a list into a promise', () => {
    expect(visaLine(facts(), 'We can sponsor visas for this role.')).toBe('The post offers a visa.');
    expect(visaLine(facts({ sponsorCountries: ['united kingdom'] }), 'We are unable to sponsor visas for this role.')).toMatch(/says no visa/);
    expect(visaLine(facts({ sponsorCountries: ['united kingdom', 'netherlands'] }), 'Nice team.')).toBe('The employer may sponsor a visa: it is on the official sponsor list for UK.');
    expect(visaLine(facts(), 'Nice team.')).toMatch(/nothing shows/);
    expect(visaLine(facts({ countries: [] }), 'Nice team.')).toBeNull();
  });
});

it('scores the open job like the app does', () => {
  expect(jobVerdict(facts({ countries: ['india'] }), 'Backend Engineer', 'You know Python and Kafka and Terraform.')).toMatch(/^Fit \d+%\. Matches 2 of 3 skills/);
  expect(jobVerdict(facts({ countries: ['india'], profile: null }), 'Backend Engineer', 'Python')).toBe('');
});

describe('Next job', () => {
  const q = { searchUrl: 'https://www.linkedin.com/jobs/search/?x', jobs: ['a', 'b'].map((url) => ({ url })) as never };
  it('takes the best job not opened yet, then the search', () => {
    expect(nextStop(q, [])).toBe('a');
    expect(nextStop(q, ['a'])).toBe('b');
    expect(nextStop(q, ['a', 'b'])).toBe(q.searchUrl);
  });
  it('remembers each job once', () => expect(withOpened(['a', 'b'], 'a')).toEqual(['b', 'a']));
});
