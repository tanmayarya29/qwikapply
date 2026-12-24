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

describe('consent texts', () => {
  it('link-time consent no longer claims the user submits everything', async () => {
    const { CONSENT_TEXT, AUTO_APPLY_CONSENT_TEXT } = await import('./types');
    expect(CONSENT_TEXT).toBe('Allow QwikApply to fill application forms in this browser using my profile. Nothing is submitted for me unless I turn on auto-apply.');
    expect(CONSENT_TEXT).not.toMatch(/I submit each/);
    expect(AUTO_APPLY_CONSENT_TEXT).toMatch(/submit LinkedIn Easy Apply applications for me/);
  });
});
