import * as cheerio from 'cheerio';
import { isRemote, reach } from '../../common/remote-reach';
import { readSponsorship } from '../../common/sponsorship';

/** "acme-corp" -> "Acme Corp" */
export function titleCaseToken(token: string): string {
  return token
    .replace(/[-_.]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Best-effort HTML -> plain text (handles entity-escaped HTML as returned by some ATS APIs). */
export function stripHtml(html: string | undefined | null): string {
  if (!html) return '';
  let src = html;
  // Some APIs return HTML escaped as entities (&lt;p&gt;...); decode once so tags can be stripped.
  if (!/<[a-z][\s\S]*>/i.test(src) && /&lt;[a-z]/i.test(src)) src = cheerio.load(`<div>${src}</div>`).root().text();
  const $ = cheerio.load(`<div>${src.replace(/<\/(p|div|li|h[1-6]|br)>/gi, '$&\n').replace(/<br\s*\/?>/gi, '\n')}</div>`);
  return $.root().text().replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

export function ensureProtocol(url: string): string {
  const t = url.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

export function cleanKeywords(keywords: string[] | undefined): string[] {
  return [...new Set((keywords ?? []).map((k) => k.trim()).filter(Boolean))].slice(0, 50);
}

/** The columns that say who can take a job: from where, and whether a visa is offered. Read again on every sync. */
export function whoCanApply(job: { title: string; location?: string | null; description: string; remoteFrom?: string[] }) {
  const countries = reach(job);
  const visa = readSponsorship(job.description, new Set(countries));
  return { remote: isRemote(job), countries, sponsorship: visa?.says ?? null, sponsorshipQuote: visa?.quote ?? null };
}
