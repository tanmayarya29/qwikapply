import { describe, expect, it } from 'vitest';
import { canonicalJobUrl, parseAlertEmail } from './alert-email';

const LI = (id: string) => `https://www.linkedin.com/comm/jobs/view/${id}/?trackingId=abc&midToken=SECRET&otpToken=SECRET2`;
const row = (id: string, title: string, line: string) => `
  <table><tr><td><a href="${LI(id)}"><img src="x.png"></a></td>
  <td><a href="${LI(id)}">${title}</a><p>${line}</p><p>Easy Apply</p><a href="${LI(id)}">View job</a></td></tr></table>`;

describe('canonicalJobUrl', () => {
  it('keeps only the job id, never the tokens in the link', () => {
    expect(canonicalJobUrl(LI('4012345678'))).toEqual({ source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/4012345678/' });
    expect(canonicalJobUrl('https://in.linkedin.com/jobs/view/backend-engineer-at-acme-4012345678')?.url).toBe('https://www.linkedin.com/jobs/view/4012345678/');
    expect(canonicalJobUrl('https://in.indeed.com/rc/clk/dl?jk=0123456789abcdef&from=ja&tk=SECRET')?.url).toBe('https://www.indeed.com/viewjob?jk=0123456789abcdef');
  });
  it('refuses look-alike hosts, other pages and other schemes', () => {
    for (const href of [
      'https://linkedin.com.evil.example/jobs/view/4012345678',
      'https://evil-linkedin.com/jobs/view/4012345678',
      'https://www.linkedin.com/comm/jobs/search?keywords=x',
      'https://www.indeed.com/viewjob?jk=<script>',
      'javascript:alert(1)',
      'not a url',
    ]) expect(canonicalJobUrl(href)).toBeNull();
  });
});

describe('parseAlertEmail', () => {
  it('reads every job once, with company and place', () => {
    const html = `<html><head><style>.a{}</style></head><body><h1>Your job alert</h1>
      ${row('4012345678', 'Backend Engineer', 'Acme &middot; Pune, India (Hybrid)')}
      ${row('4099999999', 'SRE', 'Globex · Remote')}
      <a href="https://www.linkedin.com/comm/jobs/search?x=1">See all jobs</a></body></html>`;
    expect(parseAlertEmail(html)).toEqual([
      { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/4012345678/', title: 'Backend Engineer', company: 'Acme', location: 'Pune, India (Hybrid)', jobKey: 'https://www.linkedin.com/jobs/view/4012345678/', skills: [] },
      { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/4099999999/', title: 'SRE', company: 'Globex', location: 'Remote', jobKey: 'https://www.linkedin.com/jobs/view/4099999999/', skills: [] },
    ]);
  });
  it('reads company and place from separate lines, and skips badges', () => {
    const html = `<div><h2><a href="https://www.indeed.com/viewjob?jk=0123456789abcdef">Data Engineer</a></h2><span>New</span><span>Initech</span><span>Bengaluru, Karnataka</span><p>₹20,00,000 a year</p></div>`;
    expect(parseAlertEmail(html)[0]).toMatchObject({ title: 'Data Engineer', company: 'Initech', location: 'Bengaluru, Karnataka' });
  });
  it('leaves out a job with only a button, and leaves the company empty rather than guess', () => {
    expect(parseAlertEmail(`<p><a href="${LI('4012345678')}">View job</a></p>`)).toEqual([]);
    expect(parseAlertEmail(`<p><a href="${LI('4012345678')}">Platform Engineer</a></p>`)[0]).toMatchObject({ company: null, location: null });
  });
  it('returns nothing for an ordinary email', () => {
    expect(parseAlertEmail('<p>Hello <a href="https://example.com">there</a></p>')).toEqual([]);
    expect(parseAlertEmail('')).toEqual([]);
  });
});

describe('sites read only through their emails', () => {
  it('reads Instahyre jobs with their skills, and keeps no token', () => {
    const go = 'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fjob-123456-backend-engineer-at-acme-pune%2F%3Furl_auth_token=SECRET%26x=1/1/abc';
    const html = `<div><a href="${go}"><table><tr><td><p>Backend Engineer</p><p>Acme</p><p>Pune</p><a href="${go}">Apply here</a><p>We build things for people who like things that work well.</p><div class="skills-box"><span>Go</span><span>Kafka</span></div></td></tr></table></a></div>
      <a href="https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fcandidate%2Fsettings%2F/1/abc">Settings</a>`;
    const url = 'https://www.instahyre.com/job-123456-backend-engineer-at-acme-pune/';
    expect(parseAlertEmail(html)).toEqual([{ source: 'instahyre', url, jobKey: url, title: 'Backend Engineer', company: 'Acme', location: 'Pune', skills: ['Go', 'Kafka'] }]);
  });
  it('takes company and place from the subject of an Instahyre email about one job', () => {
    const go = 'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fjob-123456-sre-at-acme-pune%2F/1/abc';
    const html = `<p>Acme has just posted a SRE job.</p><a href="${go}"><table><tr><td><a href="${go}">Apply here</a></td></tr><tr><td>Acme makes things for people who like things.</td></tr></table></a>`;
    expect(parseAlertEmail(html, 'Job | SRE at Acme (Pune)')[0]).toMatchObject({ title: 'SRE', company: 'Acme', location: 'Pune' });
  });
  it('reads Foundit jobs, keeping the job’s number but no link', () => {
    const go = 'https://www.foundit.in/rio/autoLogin/seeker/SECRET?return_url=https%3A%2F%2Fwww.foundit.in%2Fjob%2F12345678%3Fa%3Db';
    const html = `<table><tr><td><a href="${go}"><p>SRE</p></a></td></tr><tr><td>Globex Ltd</td></tr><tr><td>Bengaluru</td></tr><tr><td><a href="${go}">Quick Apply</a></td></tr></table>`;
    expect(parseAlertEmail(html)).toEqual([{ source: 'foundit', url: null, jobKey: 'foundit:12345678', title: 'SRE', company: 'Globex Ltd', location: 'Bengaluru', skills: [] }]);
  });
  it('reads Naukri jobs once each, past ratings and pay', () => {
    const go = 'https://tr.naukri.com?data=%7B%22t%22%3A%22SECRET%22%7D';
    const card = (...t: string[]) => `<a href="${go}">${t.map((x) => `<p>${x}</p>`).join('')}</a><a href="${go}">Apply</a>`;
    const html = `<a href="${go}">Naukri</a>${card('Senior Engineer (Fron...', 'Acme', '3.9', 'Hybrid - Pune, Delhi', 'Not disclosed')}${card('SRE', 'Globex', 'Pune', '3-4 Lacs PA')}${card('SRE', 'Globex', 'Pune', '3-4 Lacs PA')}<a href="${go}">View all jobs</a>`;
    const r = parseAlertEmail(html);
    expect(r.map((l) => [l.title, l.company, l.location, l.url])).toEqual([['Senior Engineer (Fron...', 'Acme', 'Hybrid - Pune, Delhi', null], ['SRE', 'Globex', 'Pune', null]]);
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });
  it('refuses look-alike hosts', () => {
    for (const href of ['https://instahyre.com.evil.example/job-1-x/', 'https://evil.example/job-1-x/', 'https://www.foundit.in/x?return_url=https%3A%2F%2Fevil.example%2Fjob%2F12345678', 'https://tr.naukri.com.evil.example?data=1'])
      expect(parseAlertEmail(`<p><a href="${href}"><p>SRE</p><p>Acme</p><p>Pune</p></a><a href="${href}">Apply</a></p>`)).toEqual([]);
  });
});
