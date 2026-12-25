import { describe, expect, it } from 'vitest';
import { arrival, withOpened } from '../shared/linkedin-queue';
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

describe('Fill next job', () => {
  const at = 1_000_000;
  it('fills only the job the press led to, in that tab, and not much later', () => {
    const going = { tabId: 1, url: 'a', at };
    expect(arrival(going, 1, 'a', at + 1000)).toBe('fill');
    expect(arrival({ ...going, url: null }, 1, 'b', at + 1000)).toBe('choose');
    expect(arrival(going, 1, 'b', at + 1000)).toBeNull();
    expect(arrival(going, 2, 'a', at + 1000)).toBeNull();
    expect(arrival(going, 1, 'a', at + 10 * 60_000)).toBeNull();
    expect(arrival(undefined, 1, 'a', at)).toBeNull();
  });
  it('remembers each job once', () => expect(withOpened(['a', 'b'], 'a')).toEqual(['b', 'a']));
});
