import { describe, expect, it } from 'vitest';
import { jobSearches, peopleSearchUrl } from './job-searches';

describe('jobSearches', () => {
  it('limits every search to the last 24 hours', () => {
    const s = jobSearches(['Backend Engineer'], ['Bengaluru']);
    const job = new URL(s.jobs[0].url);
    expect(s.jobs[0].label).toBe('Backend Engineer in Bengaluru');
    expect(job.searchParams.get('f_TPR')).toBe('r86400');
    expect(job.searchParams.get('location')).toBe('Bengaluru');
    expect(new URL(s.posts[0].url).searchParams.get('datePosted')).toBe('"past-24h"');
    expect(new URL(s.companySites[0].url).searchParams.get('tbs')).toBe('qdr:d');
  });
  it('works without places and ignores blanks', () => {
    const s = jobSearches([' ', 'SRE'], []);
    expect(s.jobs).toHaveLength(1);
    expect(s.jobs[0].label).toBe('SRE');
    expect(new URL(s.jobs[0].url).searchParams.has('location')).toBe(false);
  });
  it('asks for remote jobs with a filter, not as a place', () => {
    const [job] = jobSearches(['SRE'], ['Remote']).jobs;
    expect(job.label).toBe('SRE, remote');
    expect(new URL(job.url).searchParams.get('f_WT')).toBe('2');
    expect(new URL(job.url).searchParams.has('location')).toBe(false);
  });
  it('stays short however many roles and places are saved', () => {
    const many = Array.from({ length: 9 }, (_, i) => `r${i}`);
    const s = jobSearches(many, many);
    expect(s.jobs).toHaveLength(6);
    expect(s.posts).toHaveLength(6);
  });
  it('has nothing to offer without a role', () => {
    expect(jobSearches([], ['Pune'])).toEqual({ jobs: [], posts: [], companySites: [] });
  });
  it('encodes company names', () => {
    expect(new URL(peopleSearchUrl('AT&T', 'Data Engineer')).searchParams.get('keywords')).toBe('"AT&T" Data Engineer');
  });
});
