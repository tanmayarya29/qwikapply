import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGES, SEARCH_PAGES, signupsOpen, siteUrl } from './site';

describe('siteUrl', () => {
  it('is our own address, and nothing until that is set, so a first try-out on Vercel stays out of search results', () => {
    expect(siteUrl({ SITE_URL: 'https://example.com/' })).toBe('https://example.com');
    expect(siteUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'app.example.com' })).toBeNull();
    expect(siteUrl({})).toBeNull();
  });
});

describe('signupsOpen', () => {
  it('is open unless switched off', () => {
    expect(signupsOpen({})).toBe(true);
    expect(signupsOpen({ SIGNUPS: ' Closed ' })).toBe(false);
  });
});

describe('SEARCH_PAGES', () => {
  it('leaves out the unreviewed legal pages, which anyone can still open', () => {
    expect(SEARCH_PAGES).not.toContain('/privacy');
    expect(PUBLIC_PAGES).toEqual(expect.arrayContaining([...SEARCH_PAGES, '/terms', '/privacy']));
  });
});
