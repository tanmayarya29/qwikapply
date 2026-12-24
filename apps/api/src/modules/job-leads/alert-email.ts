import * as cheerio from 'cheerio';

export type LeadSource = 'linkedin' | 'indeed';
export interface ParsedLead {
  source: LeadSource;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
}

/** Senders whose alerts we read. Everything else in the mailbox is left alone. */
export const ALERT_SENDERS = ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com', 'alert@indeed.com', 'jobalerts@indeed.com'];

const MAX_LEADS_PER_EMAIL = 50;
const MAX_FIELD = 200;
/** Link text that is a button, not a job title. */
const BUTTON = /^(view|see|show|apply|easy apply|save|open|learn more|details|not interested|search|manage|unsubscribe)\b.{0,30}$/i;
/** Lines around a job that describe it without naming the company or place. */
const EXTRA = /^(easy apply|actively recruiting|promoted|new|remote ok|be an early applicant|\d+ (school )?(alum|connection|applicant)|(just )?posted|\d+ (minute|hour|day|week)s? ago|apply with|\$|₹|€|£|fast growing|top applicant)/i;

/**
 * The plain address of a job, built from its id. Links in these emails carry sign-in and tracking tokens, so the
 * original is never kept.
 */
export function canonicalJobUrl(href: string): { source: LeadSource; url: string } | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
    const id = /^\/(?:comm\/)?jobs\/view\/(?:[^/]*?-)?(\d{6,20})\/?$/.exec(u.pathname)?.[1];
    return id ? { source: 'linkedin', url: `https://www.linkedin.com/jobs/view/${id}/` } : null;
  }
  if (host === 'indeed.com' || host.endsWith('.indeed.com')) {
    const id = u.searchParams.get('jk');
    return id && /^[0-9a-f]{16}$/i.test(id) ? { source: 'indeed', url: `https://www.indeed.com/viewjob?jk=${id.toLowerCase()}` } : null;
  }
  return null;
}

const clean = (s: string) => s.replace(/\p{Cf}|\u034f/gu, '').replace(/\s+/g, ' ').trim();

/** Reads the jobs out of one alert email. A job with no readable title is left out rather than guessed. */
export function parseAlertEmail(html: string): ParsedLead[] {
  const $ = cheerio.load(html);
  $('style, script, head').remove();
  const byUrl = new Map<string, { source: LeadSource; links: any[] }>();
  $('a[href]').each((_, el) => {
    const job = canonicalJobUrl($(el).attr('href') ?? '');
    if (!job) return;
    const entry = byUrl.get(job.url) ?? { source: job.source, links: [] };
    entry.links.push(el);
    byUrl.set(job.url, entry);
  });

  /** Visible text under a node, one entry per text run. */
  const lines = (node: any): string[] => {
    const out: string[] = [];
    const walk = (n: any) => {
      if (n.type === 'text') {
        const t = clean(n.data);
        if (t) out.push(t);
      }
      for (const c of n.children ?? []) walk(c);
    };
    walk(node);
    return out;
  };
  const jobsIn = (node: any) => {
    const urls = new Set<string>();
    $(node).find('a[href]').each((_, a) => {
      const job = canonicalJobUrl($(a).attr('href') ?? '');
      if (job) urls.add(job.url);
    });
    return urls.size;
  };

  const leads: ParsedLead[] = [];
  for (const [url, { source, links }] of byUrl) {
    if (leads.length >= MAX_LEADS_PER_EMAIL) break;
    const titleLink = links.find((l) => lines(l).some((t) => !BUTTON.test(t)));
    if (!titleLink) continue;
    const title = lines(titleLink).find((t) => !BUTTON.test(t))!;
    // The largest block around the link that is still about this one job.
    let block = titleLink;
    while (block.parent && block.parent.type === 'tag' && !['body', 'html'].includes(block.parent.name) && jobsIn(block.parent) === 1) block = block.parent;
    const all = lines(block);
    const after = all.slice(all.indexOf(title) + 1).filter((t) => t !== title && !BUTTON.test(t) && !EXTRA.test(t));
    const [company, location] = companyAndPlace(after);
    leads.push({ source, url, title: title.slice(0, MAX_FIELD), company, location });
  }
  return leads;
}

/** "Acme · Pune, India (Hybrid)" on one line, or the company and the place on two. */
function companyAndPlace(after: string[]): [string | null, string | null] {
  const first = after[0];
  if (!first) return [null, null];
  const joined = first.split(/\s+[·•]\s+/);
  const [company, place] = joined.length > 1 ? joined : [first, after[1]?.replace(/^[·•]\s*/, '')];
  // A long sentence is a description, not a name.
  const short = (s: string | undefined, max: number) => (s && s.length <= max && /[\p{L}\p{N}]/u.test(s) ? s : null);
  const name = short(company, 100);
  return [name, name ? short(place, 100) : null];
}
