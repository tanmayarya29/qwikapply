import { describe, expect, it } from 'vitest';
import { siteUrl } from './site';

describe('siteUrl', () => {
  it('is our own address, and nothing until that is set, so a first try-out on Vercel stays out of search results', () => {
    expect(siteUrl({ SITE_URL: 'https://example.com/' })).toBe('https://example.com');
    expect(siteUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'app.example.com' })).toBeNull();
    expect(siteUrl({})).toBeNull();
  });
});
