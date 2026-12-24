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

it('the consent text says nothing is sent without the user', async () => {
  const { CONSENT_TEXT } = await import('./types');
  expect(CONSENT_TEXT).toMatch(/nothing is sent unless I press Submit on the site or tell QwikApply to submit that one/);
});
