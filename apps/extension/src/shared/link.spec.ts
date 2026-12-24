import { describe, expect, it } from 'vitest';
import { buildLinkBody } from './link';

describe('buildLinkBody', () => {
  it('sends consent: true with a trimmed code', () => {
    expect(buildLinkBody('  ABCD1234 ', true)).toEqual({ code: 'ABCD1234', name: 'Chrome extension', consent: true });
  });
  it('refuses to link without consent', () => {
    expect(() => buildLinkBody('ABCD1234', false)).toThrow(/Tick the box/);
  });
  it('refuses an empty code', () => {
    expect(() => buildLinkBody('   ', true)).toThrow(/link code/);
  });
});

it('the consent text says the user submits', async () => {
  const { CONSENT_TEXT } = await import('./types');
  expect(CONSENT_TEXT).toMatch(/I check and submit every application myself/);
});
