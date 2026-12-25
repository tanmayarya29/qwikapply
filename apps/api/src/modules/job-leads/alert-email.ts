import * as cheerio from 'cheerio';

/** Job sites whose terms leave no other way in: we read their alert emails and never the sites. */
export const ALERT_ONLY_SITES = ['instahyre', 'naukri', 'foundit'] as const;
export type AlertOnlySite = (typeof ALERT_ONLY_SITES)[number];
export type LeadSource = 'linkedin' | 'indeed' | AlertOnlySite;
export interface ParsedLead {
  source: LeadSource;
  title: string;
  company: string | null;
  location: string | null;
  /** The job's own page. Null where the site's terms forbid links into it: the user opens the email instead. */
  url: string | null;
  /** The same for one job in every email about it. */
  jobKey: string;
  /** Skills the email names for the job. */
  skills: string[];
}

/** Senders whose alerts we read. Everything else in the mailbox is left alone. */
export const ALERT_SENDERS: Record<LeadSource, string[]> = {
  linkedin: ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com'],
  indeed: ['alert@indeed.com', 'jobalerts@indeed.com'],
  instahyre: ['noreply@instahyre.com'],
  naukri: ['naukrialerts@naukri.com'],
  foundit: ['jobmessenger@monsterindia.com'],
};

const MAX_LEADS_PER_EMAIL = 50;
const MAX_FIELD = 200;
/** Link text that is a button, not a job title. */
const BUTTON = /^(view|see|show|apply|easy apply|save|open|learn more|details|not interested|search|manage|unsubscribe)\b.{0,30}$|^quick apply$/i;
/** Lines around a job that describe it without naming the company or place. */
const EXTRA = /^(easy apply|actively recruiting|promoted|new|remote ok|be an early applicant|\d+ (school )?(alum|connection|applicant)|(just )?posted|\d+ (minute|hour|day|week)s? ago|apply with|\$|₹|€|£|fast growing|top applicant|not disclosed|urgent hiring|[1-5]\.\d$)/i;

/**
 * The plain address of a job, built from its id. Links in these emails carry sign-in and tracking tokens, so the
 * original is never kept.
 */
export function canonicalJobUrl(href: string): { source: 'linkedin' | 'indeed'; url: string } | null {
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

/** The job a link in an alert email is about, whatever tracking or sign-in link it is wrapped in. */
function jobOf(href: string): { source: LeadSource; url: string | null; key: string } | null {
  const plain = canonicalJobUrl(href);
  if (plain) return { ...plain, key: plain.url };
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.hostname === 'www.instahyre.com' || /^click\d*\.instahyre\.com$/.test(u.hostname)) {
    const path = /(?:instahyre\.com|^)(?:%2F|\/)(job-\d{1,12}-[a-z0-9-]{1,200})(?:%2F|\/|$)/i.exec(u.pathname)?.[1];
    const url = path && `https://www.instahyre.com/${path.toLowerCase()}/`;
    return url ? { source: 'instahyre', url, key: url } : null;
  }
  if (u.hostname === 'www.foundit.in') {
    const id = /^https:\/\/www\.foundit\.in\/job\/(?:[a-z0-9-]*-)?(\d{4,15})(?:[?/]|$)/i.exec(u.searchParams.get('return_url') ?? href)?.[1];
    return id ? { source: 'foundit', url: null, key: `foundit:${id}` } : null;
  }
  return null;
}

const clean = (s: string) => s.replace(/\p{Cf}|\u034f/gu, '').replace(/\s+/g, ' ').trim();

/** Reads the jobs out of one alert email. A job with no readable title is left out rather than guessed. */
export function parseAlertEmail(html: string, subject = ''): ParsedLead[] {
  const $ = cheerio.load(html);
  $('style, script, head').remove();
  const byKey = new Map<string, { source: LeadSource; url: string | null; links: any[] }>();
  $('a[href]').each((_, el) => {
    const job = jobOf($(el).attr('href') ?? '');
    if (!job) return;
    const entry = byKey.get(job.key) ?? { source: job.source, url: job.url, links: [] };
    entry.links.push(el);
    byKey.set(job.key, entry);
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
    const found = new Set<string>();
    $(node).find('a[href]').each((_, a) => {
      const job = jobOf($(a).attr('href') ?? '');
      if (job) found.add(job.key);
    });
    return found.size;
  };

  const leads: ParsedLead[] = [];
  for (const [jobKey, { source, url, links }] of byKey) {
    if (leads.length >= MAX_LEADS_PER_EMAIL) break;
    const titleLink = links.find((l) => lines(l).some((t) => !BUTTON.test(t)));
    if (!titleLink) continue;
    const title = lines(titleLink).find((t) => !BUTTON.test(t))!;
    // The largest block around the link that is still about this one job.
    let block = titleLink;
    while (block.parent && block.parent.type === 'tag' && !['body', 'html'].includes(block.parent.name) && jobsIn(block.parent) === 1) block = block.parent;
    const all = lines(block);
    const after = all.slice(all.indexOf(title) + 1).filter((t) => t !== title && !BUTTON.test(t) && !EXTRA.test(t));
    // Instahyre's email about one new job names the role, company and place cleanly only in its subject.
    const one = source === 'instahyre' && byKey.size === 1 ? /^Job \| (.+) at (.+?) \(([^()]+)\)$/.exec(clean(subject)) : null;
    const [company, location] = one ? [one[2].slice(0, MAX_FIELD), one[3].slice(0, MAX_FIELD)] : companyAndPlace(after);
    const skills = source === 'instahyre' ? $(block).find('.skills-box').first().find('span').toArray().map((s) => clean($(s).text())).filter(Boolean).slice(0, 20) : [];
    leads.push({ source, url, jobKey, title: (one?.[1] ?? title).slice(0, MAX_FIELD), company, location, skills });
  }

  // Naukri's links say nothing about the job, so a job there is known by its text: one link holds title, company and
  // place, and the link right after it is its Apply button.
  const naukri = $('a[href^="https://tr.naukri.com"]').toArray();
  naukri.forEach((el, i) => {
    const [title, ...rest] = lines(el);
    const next = naukri[i + 1];
    if (!title || rest.length < 2 || !next || !/^apply( now)?$/i.test(lines(next).join(' ')) || leads.length >= MAX_LEADS_PER_EMAIL) return;
    const [company, location] = companyAndPlace(rest.filter((t) => !EXTRA.test(t)));
    const jobKey = `naukri:${[title, company, location].map((s) => (s ?? '').toLowerCase()).join('|')}`.slice(0, 500);
    if (leads.some((l) => l.jobKey === jobKey)) return;
    leads.push({ source: 'naukri', url: null, jobKey, title: title.slice(0, MAX_FIELD), company, location, skills: [] });
  });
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
