import { describe, expect, it } from 'vitest';
import { siteUrl } from './site';

describe('siteUrl', () => {
  it('uses our own address first, then the production one Vercel gives, and none for previews', () => {
    expect(siteUrl({ SITE_URL: 'https://example.com/' })).toBe('https://example.com');
    expect(siteUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'app.example.com' })).toBe('https://app.example.com');
    expect(siteUrl({ VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'app.example.com' })).toBeNull();
    expect(siteUrl({})).toBeNull();
  });
});
