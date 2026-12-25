import type { Metadata } from 'next';

/** The public address, for search engines and link previews. Null until SITE_URL is set, on Vercel too, so a first try-out never ends up in search results. */
export function siteUrl(env: Record<string, string | undefined> = process.env): string | null {
  const own = env.SITE_URL?.trim();
  return own ? own.replace(/\/+$/, '') : null;
}

/** Pages anyone can read, and the only ones search engines are sent to. The front page is /welcome behind the scenes. */
export const PUBLIC_PAGES = ['/', '/autofill-job-applications', '/jobs-with-visa-sponsorship', '/terms', '/privacy'];

/** How a public page looks when someone shares its link. */
export function shareCard(title: string, description: string, url: string): Metadata['openGraph'] {
  return { title, description, url, siteName: 'QwikApply', type: 'website', images: [{ url: '/og.png', width: 1200, height: 630, alt: 'A job application with every field filled in except one new question' }] };
}
