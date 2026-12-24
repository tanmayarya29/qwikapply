import { describe, expect, it } from 'vitest';
import { AtsRegistry } from './ats.registry';
import { AshbyAdapter } from './ashby.adapter';
import { GreenhouseAdapter } from './greenhouse.adapter';
import { LeverAdapter } from './lever.adapter';
import { SmartRecruitersAdapter } from './smartrecruiters.adapter';
import { WorkableAdapter } from './workable.adapter';

const gh = new GreenhouseAdapter({ humanDelay: false });
const lever = new LeverAdapter({ humanDelay: false });
const ashby = new AshbyAdapter({ humanDelay: false });
const sr = new SmartRecruitersAdapter({ humanDelay: false });
const wk = new WorkableAdapter({ humanDelay: false });
const UUID = '6ed76ce8-4156-4b60-b120-403538bd66cd';

describe('GreenhouseAdapter.parseUrl', () => {
  it.each([
    ['https://boards.greenhouse.io/acme', { boardToken: 'acme' }],
    ['https://boards.greenhouse.io/acme/jobs/12345', { boardToken: 'acme', jobId: '12345' }],
    ['https://boards.greenhouse.io/acme/jobs/12345?gh_src=abc', { boardToken: 'acme', jobId: '12345' }],
    ['https://job-boards.greenhouse.io/acme/jobs/987654321', { boardToken: 'acme', jobId: '987654321' }],
    ['https://job-boards.greenhouse.io/acme', { boardToken: 'acme' }],
    ['https://boards.greenhouse.io/embed/job_app?for=acme&token=555', { boardToken: 'acme', jobId: '555' }],
    ['https://job-boards.greenhouse.io/embed/job_app?for=acme&validityToken=xyz&token=555', { boardToken: 'acme', jobId: '555' }],
    ['https://boards.greenhouse.io/embed/job_board?for=acme', { boardToken: 'acme' }],
    ['https://boards-api.greenhouse.io/v1/boards/acme/jobs/777', { boardToken: 'acme', jobId: '777' }],
    ['https://boards-api.greenhouse.io/v1/boards/acme/jobs', { boardToken: 'acme' }],
    ['HTTPS://Boards.Greenhouse.io/acme-co_1/jobs/42/', { boardToken: 'acme-co_1', jobId: '42' }],
  ])('parses %s', (url, expected) => {
    expect(gh.parseUrl(url)).toEqual(expected);
  });

  it.each([
    'https://careers.airbnb.com/positions/8365363?gh_jid=8365363', // custom domain
    'https://boards.greenhouse.io/embed/job_app?token=555', // no board
    'https://boards.greenhouse.io/', // no token
    'https://job-boards.eu.greenhouse.io/acme/jobs/1', // EU unsupported
    'https://jobs.lever.co/acme',
    'https://evil.example.com/boards.greenhouse.io/acme',
    'https://boards.greenhouse.io.evil.com/acme',
    'ftp://boards.greenhouse.io/acme',
    'not a url',
    '',
  ])('rejects %s', (url) => {
    expect(gh.parseUrl(url)).toBeNull();
  });

  it('ignores non-numeric job ids but keeps board', () => {
    expect(gh.parseUrl('https://boards.greenhouse.io/acme/jobs/abc')).toEqual({ boardToken: 'acme' });
  });
});

describe('LeverAdapter.parseUrl', () => {
  it.each([
    ['https://jobs.lever.co/acme', { boardToken: 'acme' }],
    [`https://jobs.lever.co/acme/${UUID}`, { boardToken: 'acme', jobId: UUID }],
    [`https://jobs.lever.co/acme/${UUID}/apply`, { boardToken: 'acme', jobId: UUID }],
    [`https://jobs.lever.co/acme/${UUID}/apply?lever-source=LinkedIn`, { boardToken: 'acme', jobId: UUID }],
    [`https://jobs.lever.co/acme/${UUID}/thanks`, { boardToken: 'acme', jobId: UUID }],
    ['https://jobs.lever.co/acme?team=Eng', { boardToken: 'acme' }],
    [`https://api.lever.co/v0/postings/acme/${UUID}`, { boardToken: 'acme', jobId: UUID }],
    ['https://api.lever.co/v0/postings/acme?mode=json', { boardToken: 'acme' }],
  ])('parses %s', (url, expected) => {
    expect(lever.parseUrl(url)).toEqual(expected);
  });

  it.each([
    'https://jobs.eu.lever.co/acme',
    'https://careers.acme.com/jobs?lever-origin=applied',
    'https://jobs.lever.co/',
    'https://lever.co/acme',
    'https://jobs.lever.co.evil.com/acme',
    'https://boards.greenhouse.io/acme',
    'garbage',
  ])('rejects %s', (url) => {
    expect(lever.parseUrl(url)).toBeNull();
  });

  it('keeps board when the second segment is not a uuid', () => {
    expect(lever.parseUrl('https://jobs.lever.co/acme/not-a-uuid')).toEqual({ boardToken: 'acme' });
  });
});

describe('AshbyAdapter.parseUrl', () => {
  it.each([
    ['https://jobs.ashbyhq.com/Acme', { boardToken: 'Acme' }],
    [`https://jobs.ashbyhq.com/acme/${UUID}`, { boardToken: 'acme', jobId: UUID }],
    [`https://jobs.ashbyhq.com/acme/${UUID}/application`, { boardToken: 'acme', jobId: UUID }],
    [`https://jobs.ashbyhq.com/acme/${UUID}/application?utm_source=x`, { boardToken: 'acme', jobId: UUID }],
    ['https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true', { boardToken: 'acme' }],
  ])('parses %s', (url, expected) => {
    expect(ashby.parseUrl(url)).toEqual(expected);
  });

  it.each([
    'https://careers.acme.com/jobs?ashby_jid=' + UUID, // custom domain embed
    'https://jobs.ashbyhq.com/',
    'https://ashbyhq.com/acme',
    'https://jobs.ashbyhq.com.evil.io/acme',
    'https://api.ashbyhq.com/other/acme',
    'nope',
  ])('rejects %s', (url) => {
    expect(ashby.parseUrl(url)).toBeNull();
  });
});

describe('SmartRecruitersAdapter.parseUrl', () => {
  it.each([
    ['https://jobs.smartrecruiters.com/Acme', { boardToken: 'Acme' }],
    ['https://jobs.smartrecruiters.com/Acme/744000158320111', { boardToken: 'Acme', jobId: '744000158320111' }],
    ['https://jobs.smartrecruiters.com/Acme/744000158320111-senior-engineer', { boardToken: 'Acme', jobId: '744000158320111' }],
    ['https://jobs.smartrecruiters.com/Acme/744000158320111-senior-engineer?oga=true', { boardToken: 'Acme', jobId: '744000158320111' }],
    ['https://careers.smartrecruiters.com/Acme', { boardToken: 'Acme' }],
    ['https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/6ed76ce8-4156-4b60-b120-403538bd66cd?dcr_ci=Acme', { boardToken: 'Acme' }],
    ['https://api.smartrecruiters.com/v1/companies/Acme/postings', { boardToken: 'Acme' }],
    ['https://api.smartrecruiters.com/v1/companies/Acme/postings/744000158320111', { boardToken: 'Acme', jobId: '744000158320111' }],
  ])('parses %s', (url, expected) => {
    expect(sr.parseUrl(url)).toEqual(expected);
  });

  it.each([
    'https://jobs.smartrecruiters.com/',
    'https://smartrecruiters.com/Acme',
    'https://jobs.smartrecruiters.com.evil.io/Acme',
    'https://evil.io/jobs.smartrecruiters.com/Acme',
    'https://api.smartrecruiters.com/v1/other/Acme',
    'https://jobs.smartrecruiters.com/oneclick-ui/company',
    'https://careers.acme.com/jobs',
    'nope',
  ])('rejects %s', (url) => {
    expect(sr.parseUrl(url)).toBeNull();
  });

  it('keeps the board when the second segment is not a posting id', () => {
    expect(sr.parseUrl('https://jobs.smartrecruiters.com/Acme/about')).toEqual({ boardToken: 'Acme' });
  });
});

describe('WorkableAdapter.parseUrl', () => {
  it.each([
    ['https://apply.workable.com/acme', { boardToken: 'acme' }],
    ['https://apply.workable.com/acme/', { boardToken: 'acme' }],
    ['https://apply.workable.com/acme/j/DB4D7C0EC8', { boardToken: 'acme', jobId: 'DB4D7C0EC8' }],
    ['https://apply.workable.com/acme/j/DB4D7C0EC8/', { boardToken: 'acme', jobId: 'DB4D7C0EC8' }],
    ['https://apply.workable.com/acme/j/DB4D7C0EC8/apply/', { boardToken: 'acme', jobId: 'DB4D7C0EC8' }],
    ['https://apply.workable.com/acme/j/DB4D7C0EC8/apply/?utm_source=x', { boardToken: 'acme', jobId: 'DB4D7C0EC8' }],
    ['https://apply.workable.com/api/v3/accounts/acme/jobs', { boardToken: 'acme' }],
    ['https://apply.workable.com/api/v1/widget/accounts/acme?details=true', { boardToken: 'acme' }],
  ])('parses %s', (url, expected) => {
    expect(wk.parseUrl(url)).toEqual(expected);
  });

  it.each([
    'https://apply.workable.com/j/DB4D7C0EC8', // account-less short link: no board to key on
    'https://apply.workable.com/',
    'https://workable.com/acme',
    'https://apply.workable.com.evil.io/acme',
    'https://evil.io/apply.workable.com/acme',
    'ftp://apply.workable.com/acme',
    'nope',
  ])('rejects %s', (url) => {
    expect(wk.parseUrl(url)).toBeNull();
  });

  it('keeps the board when the shortcode is malformed', () => {
    expect(wk.parseUrl('https://apply.workable.com/acme/j/x')).toEqual({ boardToken: 'acme' });
  });
});

describe('AtsRegistry', () => {
  const reg = new AtsRegistry();
  it('routes URLs to the right adapter', () => {
    expect(reg.forUrl('https://boards.greenhouse.io/acme/jobs/1')?.id).toBe('greenhouse');
    expect(reg.forUrl(`https://jobs.lever.co/acme/${UUID}`)?.id).toBe('lever');
    expect(reg.forUrl(`https://jobs.ashbyhq.com/acme/${UUID}`)?.id).toBe('ashby');
    expect(reg.forUrl('https://jobs.smartrecruiters.com/Acme/744000158320111-x')?.id).toBe('smartrecruiters');
    expect(reg.forUrl('https://apply.workable.com/acme/j/DB4D7C0EC8/')?.id).toBe('workable');
    expect(reg.forUrl('https://example.com/careers')).toBeNull();
  });
  it('get/all', () => {
    expect(reg.get('lever').id).toBe('lever');
    expect(reg.all().map((a) => a.id).sort()).toEqual(['ashby', 'greenhouse', 'lever', 'smartrecruiters', 'workable']);
    expect(() => reg.get('workday' as never)).toThrow();
  });
});
