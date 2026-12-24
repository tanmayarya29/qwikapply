import type { Metadata } from 'next';

/** The public address, for search engines and link previews. Null until the site has one: then nothing is indexed. */
export function siteUrl(env: Record<string, string | undefined> = process.env): string | null {
  const own = env.SITE_URL?.trim();
  if (own) return own.replace(/\/+$/, '');
  // Set by Vercel. Preview builds get no address, so they stay out of search results.
  if (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return null;
}

/** Pages anyone can read, and the only ones search engines are sent to. The front page is /welcome behind the scenes. */
export const PUBLIC_PAGES = ['/', '/autofill-job-applications', '/jobs-with-visa-sponsorship', '/terms', '/privacy'];

/** How a public page looks when someone shares its link. */
export function shareCard(title: string, description: string, url: string): Metadata['openGraph'] {
  return { title, description, url, siteName: 'QwikApply', type: 'website', images: [{ url: '/og.png', width: 1200, height: 630, alt: 'A job application with every field filled in except one new question' }] };
}
