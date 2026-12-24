import { describe, expect, it } from 'vitest';
import { isLinkedIn, jobNames, keywordProblem, linkedInJobUrl, signInState } from './linkedin';

describe('linkedInJobUrl', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/4012345678/?refId=abc', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://in.linkedin.com/jobs/view/engineer-at-acme-4012345678', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=x', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://www.linkedin.com/jobs/', null],
    ['https://www.linkedin.com/in/someone?currentJobId=4012345678', null],
    ['https://linkedin.com.evil.test/jobs/view/4012345678/', null],
    ['not a url', null],
  ])('%s', (href, want) => expect(linkedInJobUrl(href)).toBe(want));
});

describe('jobNames', () => {
  it('reads the button label first, then the tab title', () => {
    expect(jobNames('Easy Apply to Engineer at Scale at Acme', '')).toEqual({ title: 'Engineer at Scale', company: 'Acme' });
    expect(jobNames('Easy Apply', '(3) Backend Engineer | Acme | LinkedIn')).toEqual({ title: 'Backend Engineer', company: 'Acme' });
    expect(jobNames('Easy Apply', '(3) backend jobs | LinkedIn')).toEqual({});
  });
});

describe('keywordProblem', () => {
  it('matches whole words, both ways', () => {
    expect(keywordProblem('We use JavaScript', { excludeKeywords: ['java'], includeKeywords: [] })).toBeNull();
    expect(keywordProblem('We use Java', { excludeKeywords: ['java'], includeKeywords: [] })).toContain('java');
    expect(keywordProblem('We use C++ daily', { excludeKeywords: [], includeKeywords: ['c++'] })).toBeNull();
    expect(keywordProblem('We use Go', { excludeKeywords: [], includeKeywords: ['rust'] })).toContain('must-have');
  });
});

describe('signInState', () => {
  const at = (path: string, body = '') => signInState(new DOMParser().parseFromString(body, 'text/html'), `https://www.linkedin.com${path}`);
  it('goes by the address and the menu, and says nothing when unsure', () => {
    expect(at('/jobs/', '<a href="https://www.linkedin.com/mynetwork/?x=1">My Network</a>')).toBe('signed_in');
    expect(at('/jobs/view/4012345678/', '<a href="https://www.linkedin.com/login?x=1">Sign in</a>')).toBe('signed_out');
    expect(at('/authwall?trk=x')).toBe('signed_out');
    expect(at('/login')).toBe('signed_out');
    expect(at('/jobs/', '<h1>Loading</h1>')).toBeNull();
  });
});

it('isLinkedIn takes only LinkedIn itself', () => {
  expect(isLinkedIn('https://www.linkedin.com/jobs/')).toBe(true);
  expect(isLinkedIn('https://www.linkedin.com.evil.test/jobs/')).toBe(false);
  expect(isLinkedIn(undefined)).toBe(false);
});
