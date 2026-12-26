import { describe, expect, it } from 'vitest';
import { extractSiteCode, mailDomainsFor, ownDomain, sentBySite } from './site-code';

describe('who a code may come from', () => {
  it.each([['careers.acme.com', 'acme.com'], ['careers.acme.co.uk', 'acme.co.uk'], ['acme.wd5.myworkdayjobs.com', 'myworkdayjobs.com'], ['acme.com.sg', 'acme.com.sg']])('%s belongs to %s', (host, own) => {
    expect(ownDomain(host)).toBe(own);
  });
  it('takes the site itself and its hiring system’s mail domain', () => {
    expect(sentBySite('Acme Careers <no-reply@mail.acme.com>', 'careers.acme.com')).toBe(true);
    expect(sentBySite('acme@myworkday.com', 'acme.wd5.myworkdayjobs.com')).toBe(true);
    expect(mailDomainsFor('jobs.example.com')).toEqual(['example.com']);
  });
  it('leaves the codes of big account providers to the user', () => {
    expect(sentBySite('no-reply@accounts.google.com', 'sites.google.com')).toBe(false);
  });
  it.each([
    'no-reply@bank.example',
    '"no-reply@acme.com" <x@evil.example>',
    'x@acme.com.evil.example',
    'x@notacme.com',
    'acme.com',
    '',
  ])('refuses %s', (from) => {
    expect(sentBySite(from, 'careers.acme.com')).toBe(false);
  });
});

describe('the code in the email', () => {
  it.each([
    ['Your verification code', 'Your code is 482913. It expires in 10 minutes.', '482913'],
    ['482913 is your Acme code', 'Use it to sign in.', '482913'],
    ['Confirm your account', '<style>.a{width:123456px}</style><p>Enter this verification code:</p><h1>90 12</h1><h1>4821</h1>', '4821'],
    ['One-time passcode', 'Passcode: 482 913', '482913'],
    ['Verification code', 'AB12CD', 'AB12CD'],
    ['Your code', 'Code: 482913\n© 2026 Acme, PO Box 94105', '482913'],
  ])('%s: %s', (subject, body, code) => {
    expect(extractSiteCode(subject, body)).toBe(code);
  });
  it.each([
    ['two numbers that could be it', 'Your code', 'Code 482913 or code 771204'],
    ['no mention of a code', 'Interview', 'Call 482913'],
    ['a number in a link', 'Your code', 'https://acme.com/code/482913'],
    ['a phone number', 'Your code', 'Your code is below. Call 555-123-4567'],
    ['a job number', 'Your code', 'The code for job 482913 is in the app'],
  ])('nothing for %s', (_, subject, body) => {
    expect(extractSiteCode(subject, body)).toBeNull();
  });
});
