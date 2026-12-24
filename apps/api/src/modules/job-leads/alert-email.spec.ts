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
      { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/4012345678/', title: 'Backend Engineer', company: 'Acme', location: 'Pune, India (Hybrid)' },
      { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/4099999999/', title: 'SRE', company: 'Globex', location: 'Remote' },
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
