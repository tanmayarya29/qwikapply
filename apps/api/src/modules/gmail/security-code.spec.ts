import { describe, it, expect } from 'vitest';
import { codeIsFor, extractSecurityCode } from './security-code';

describe('extractSecurityCode', () => {
  it('reads the code after "security code" in a plain-text Greenhouse email', () => {
    const body = `Hi Ada,\n\nCopy and paste this code into the security code field on your application:\n\n    aB3dE9xZ\n\nAfter you enter the code, resubmit your application.\n\nYour application ID is 12345678 submitted 2026-11-17.`;
    expect(extractSecurityCode('Security code for your application to Acme', body)).toBe('aB3dE9xZ');
  });

  it('reads "Your security code is: X" inline and keeps case', () => {
    expect(extractSecurityCode('Verify', 'Your security code is: Qw9Rt2Yp. Thanks')).toBe('Qw9Rt2Yp');
  });

  it('reads a code out of an HTML-only email', () => {
    const html = '<html><style>.a{color:red}</style><body><p>Copy and paste this code into the <b>security code</b> field:</p><h1 style="x">Zk4mN8vB</h1><p>Order #20261117</p></body></html>';
    expect(extractSecurityCode('Your code', html)).toBe('Zk4mN8vB');
  });

  it('accepts an all-digit code only directly after the phrase', () => {
    expect(extractSecurityCode('x', 'security code: 48291735')).toBe('48291735');
  });

  it('reads an all-digit code at the end of the sentence that asks for it', () => {
    const say = 'Copy and paste this code into the security code field on your application:';
    const rest = 'After you enter the code, resubmit your application. Your application ID is 87654321.';
    const subject = 'Security code for your application to Acme';
    expect(extractSecurityCode(subject, `Hi Ada,\n\n${say}\n\n04820917\n\n${rest}`)).toBe('04820917');
    expect(extractSecurityCode(subject, `<p>${say}</p><h1>04820917</h1><p>${rest}</p>`)).toBe('04820917');
    expect(extractSecurityCode(subject, `We got your application. ${rest}`)).toBeNull();
  });

  it('does not mistake words, dates or order numbers for the code', () => {
    expect(extractSecurityCode('Order shipped', 'Order 20261117 on 2026-11-17. Tracking AB123456 arrives soon.')).toBeNull();
    // no security phrase near: "Security" itself and "Applicant" style words are not codes
    expect(extractSecurityCode('Security code', 'Security notice for applicants. Reference 11223344 dated 20261117.')).toBeNull();
  });

  it('does not take the word "security" or "approved" as the code', () => {
    expect(extractSecurityCode('Your security code', 'Use the security code below to continue.\nSecurity\n')).toBeNull();
  });

  it('returns null without any security/verification phrase', () => {
    expect(extractSecurityCode('Thanks for applying', 'We received your application. Ref a1B2c3D4.')).toBeNull();
  });

  it('works with "verification code" wording', () => {
    expect(extractSecurityCode('Verify', 'Your verification code is hT7wq3Lc')).toBe('hT7wq3Lc');
  });

  it('falls back to a standalone code line when the phrase appears elsewhere', () => {
    expect(extractSecurityCode('Security code for Acme', 'Hello\n\nKm2Pq8Zx\n\nUse the code above.')).toBe('Km2Pq8Zx');
  });
});

describe('codeIsFor', () => {
  it('leaves another company’s code alone', () => {
    expect(codeIsFor('Security code for your application to Acme', 'Acme, Inc.')).toBe(true);
    expect(codeIsFor('Security code for your application to Initech', 'Acme')).toBe(false);
    expect(codeIsFor('Your security code', 'Acme')).toBe(true);
  });
});
