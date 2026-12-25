import { describe, expect, it } from 'vitest';
import { companyApplyUrl, isLinkedIn, jobNames, keywordProblem, linkedInJobUrl, signInState } from './linkedin';

describe('linkedInJobUrl', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/4012345678/?refId=abc', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://in.linkedin.com/jobs/view/engineer-at-acme-4012345678', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=x', 'https://www.linkedin.com/jobs/view/4012345678/'],
    // The address while the Easy Apply form is open.
    ['https://www.linkedin.com/jobs/view/4012345678/apply/?companyName=Acme', 'https://www.linkedin.com/jobs/view/4012345678/'],
    ['https://www.linkedin.com/jobs/', null],
    ['https://www.linkedin.com/in/someone?currentJobId=4012345678', null],
    ['https://linkedin.com.evil.test/jobs/view/4012345678/', null],
    ['not a url', null],
  ])('%s', (href, want) => expect(linkedInJobUrl(href)).toBe(want));
});

describe('companyApplyUrl', () => {
  it.each([
    ['https://www.linkedin.com/safety/go/?url=https%3A%2F%2Fjobs.lever.co%2Facme%2F1%3Fsrc%3Dli&trk=x', 'https://jobs.lever.co/acme/1?src=li'],
    ['https://careers.example.com/42', 'https://careers.example.com/42'],
    ['https://www.linkedin.com/jobs/view/4012345678/', null],
    ['https://www.linkedin.com/safety/go/?url=javascript%3Aalert(1)', null],
    ['https://www.linkedin.com/safety/go/', null],
    [null, null],
  ])('%s', (href, want) => expect(companyApplyUrl(href)).toBe(want));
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
  const at = (path: string, body = '', settled = false) => signInState(new DOMParser().parseFromString(body, 'text/html'), `https://www.linkedin.com${path}`, settled);
  it('goes by the address and the menu, and says nothing when unsure', () => {
    expect(at('/jobs/', '<a href="https://www.linkedin.com/mynetwork/?x=1">My Network</a>')).toBe('signed_in');
    expect(at('/jobs/view/4012345678/', '<a href="https://www.linkedin.com/login?x=1">Sign in</a>')).toBe('signed_out');
    expect(at('/authwall?trk=x')).toBe('signed_out');
    expect(at('/login')).toBe('signed_out');
    expect(at('/jobs/', '<h1>Loading</h1>')).toBeNull();
  });
  it('still tells when the menu has no links it knows', () => {
    expect(at('/feed/', '<main></main>')).toBe('signed_in');
    expect(at('/feed/', '<a href="/login">Sign in</a>')).toBe('signed_out');
    const full = '<button>Me</button><button>Jobs</button><a href="/jobs/a">A</a><a href="/jobs/b">B</a><a href="/jobs/c">C</a>';
    expect(at('/jobs/', full)).toBeNull();
    expect(at('/jobs/', full, true)).toBe('signed_in');
    expect(at('/jobs/', `${full}<a href="https://www.linkedin.com/login">Sign in</a>`, true)).toBe('signed_out');
    expect(at('/jobs/', '<p>Something went wrong</p>', true)).toBeNull();
  });
});

it('isLinkedIn takes only LinkedIn itself', () => {
  expect(isLinkedIn('https://www.linkedin.com/jobs/')).toBe(true);
  expect(isLinkedIn('https://www.linkedin.com.evil.test/jobs/')).toBe(false);
  expect(isLinkedIn(undefined)).toBe(false);
});
