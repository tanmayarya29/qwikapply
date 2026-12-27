import type { Metadata } from 'next';

/** The public address, for search engines and link previews. Null until SITE_URL is set, on Vercel too, so a first try-out never ends up in search results. */
export function siteUrl(env: Record<string, string | undefined> = process.env): string | null {
  const own = env.SITE_URL?.trim();
  return own ? own.replace(/\/+$/, '') : null;
}

/** The pages search engines are sent to. The front page is /welcome behind the scenes. */
export const SEARCH_PAGES = ['/', '/autofill-job-applications', '/is-auto-apply-safe', '/job-application-form-answers', '/jobs-with-visa-sponsorship', '/photo-signature-resizer', '/photo-signature-resizer/upsc', '/photo-signature-resizer/ibps', '/open-source-auto-apply', '/expected-ctc-and-notice-period'];

/** The public code. */
export const REPO_URL = 'https://github.com/tanmayarya29/qwikapply';

/** Pages anyone can read. The terms and privacy pages stay out of search until a lawyer has read them. */
export const PUBLIC_PAGES = [...SEARCH_PAGES, '/terms', '/privacy'];

/** SIGNUPS=closed takes "Create account" off the site during a private test. The API decides who may really register (SIGNUP_EMAILS). */
export function signupsOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.SIGNUPS?.trim().toLowerCase() !== 'closed';
}

/** How a public page looks when someone shares its link. */
export function shareCard(title: string, description: string, url: string): Metadata['openGraph'] {
  return { title, description, url, siteName: 'QwikApply', type: 'website', images: [{ url: '/og.png', width: 1200, height: 630, alt: 'A job application with every field filled in except one new question' }] };
}
