import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { companyKeys } from '../linkedin-connections/company-names';
import { hiringAddresses } from './addresses';

/**
 * Looks for the address a company gives out on its own site for questions about jobs. It reads a few public pages, the
 * way a visitor would, and keeps to robots.txt. A site counts only when it proves to be this company's; an address counts
 * only when the page offers it for jobs. Nothing is made up from names.
 */
export interface CompanyToFind {
  name: string;
  /** Known for certain, not worked out from the name. */
  domain: string | null;
  boardToken: string | null;
  jobs: { title: string; description: string }[];
}
export type ReadPage = (url: string) => Promise<{ url: string; html: string } | null>;

const PATHS = ['/careers', '/jobs', '/contact', '/career', '/contact-us', '/join-us'];
const ENDINGS = ['com', 'ai', 'io', 'co', 'in'];
const AGENT = 'QwikApply';
const MAX_BYTES = 2_000_000;

const norm = (s: string) => s.toLowerCase().replace(/&amp;/g, '&').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** Fetches one public page. Every redirect is checked too, so a site cannot point us at a private address. */
export async function readPublicPage(raw: string): Promise<{ url: string; html: string } | null> {
  try {
    let url = await assertPublicHttpUrl(raw);
    for (let hop = 0; hop < 5; hop++) {
      const res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': `Mozilla/5.0 (compatible; ${AGENT})`, accept: 'text/html,text/plain' }, signal: AbortSignal.timeout(10_000) });
      const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!to) {
        if (!res.ok || !/text\/(html|plain)/.test(res.headers.get('content-type') ?? '')) return null;
        return { url: url.href, html: (await res.text()).slice(0, MAX_BYTES) };
      }
      url = await assertPublicHttpUrl(new URL(to, url).href);
    }
  } catch {
    /* no such site, or it does not answer */
  }
  return null;
}

/** The paths robots.txt closes to us. A rule with wildcards closes everything from its fixed part on. */
export function closedPaths(robots: string): string[] {
  const closed: string[] = [];
  let ours = false;
  let inAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const value = m[2].trim();
    if (m[1].toLowerCase() === 'user-agent') {
      const matches = value === '*' || value.toLowerCase() === AGENT.toLowerCase();
      ours = inAgents ? ours || matches : matches;
      inAgents = true;
    } else {
      inAgents = false;
      if (ours && value) closed.push(value.split('*')[0].replace(/\$$/, '') || '/');
    }
  }
  return closed;
}

export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\b[^>]*href=["']mailto:([^"'?]+)[^>]*>/gi, ' $1 ')
    .replace(/<\/(p|div|li|h\d|section|td|tr)>|<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|#160);/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#64;|&commat;/g, '@')
    .replace(/&(rsquo|#8217|#39|apos);/g, '’')
    .replace(/(?:\s*\.\s*){2,}/g, '. ')
    .replace(/\s+/g, ' ');
}

/**
 * Hosts to try. Certain ones: the stored domain, or a site that the posting itself links to and that carries the company's
 * name. The rest are worked out from the name and have to prove themselves (isTheirSite).
 */
export function sitesToTry(c: CompanyToFind): { host: string; sure: boolean }[] {
  const out = new Map<string, boolean>();
  if (c.domain) out.set(bareHost(c.domain), true);
  const words = companyKeys(c.name)?.key.split(' ') ?? [];
  const joined = words.join('');
  if (joined.length < 3 || !/^[a-z0-9]+$/.test(joined)) return [...out].map(([host, sure]) => ({ host, sure }));
  for (const { description } of c.jobs) {
    for (const m of description.matchAll(/(?:https?:\/\/|@|\bwww\.)((?:[a-z0-9-]+\.)+[a-z]{2,})/gi)) {
      const host = bareHost(m[1]);
      if (host.split('.').some((part) => part.replace(/-/g, '') === joined) && !out.has(host)) out.set(host, true);
    }
  }
  for (const end of ENDINGS) if (!out.has(`${joined}.${end}`)) out.set(`${joined}.${end}`, false);
  return [...out].slice(0, 6).map(([host, sure]) => ({ host, sure }));
}

/** Two companies can share a name: the site has to name this one and carry its job, or its job board. */
export function isTheirSite(c: CompanyToFind, home: string, pages: string[]): boolean {
  const key = companyKeys(c.name)?.key;
  const heads = [/<title[^>]*>([^<]*)/i, /property=["']og:site_name["'][^>]*content=["']([^"']*)/i].map((re) => norm(re.exec(home)?.[1] ?? ''));
  if (!key || !heads.some((h) => ` ${h} `.includes(` ${key} `))) return false;
  const all = pages.join('\n');
  if (c.boardToken && new RegExp(`(?:greenhouse\\.io|lever\\.co|ashbyhq\\.com|workable\\.com|smartrecruiters\\.com)/(?:[^"'\\s]*[/=])?${c.boardToken.replace(/[^\w-]/g, '')}\\b`, 'i').test(all)) return true;
  const text = ` ${norm(pageText(all))} `;
  return c.jobs.some((j) => norm(j.title).split(' ').length > 1 && text.includes(` ${norm(j.title)} `));
}

export async function findHiringAddress(c: CompanyToFind, read: ReadPage = readPublicPage, pause = () => new Promise<void>((r) => setTimeout(r, 1000))): Promise<{ email: string; url: string } | null> {
  for (const { host, sure } of sitesToTry(c)) {
    const robots = await read(`https://${host}/robots.txt`);
    const closed = robots && !/<html/i.test(robots.html) ? closedPaths(robots.html) : [];
    const open = (path: string) => !closed.some((p) => path.startsWith(p));
    if (!open('/')) continue;
    const home = await read(`https://${host}/`);
    if (!home) continue;
    const pages = [home];
    for (const path of PATHS.filter(open)) {
      await pause();
      const page = await read(new URL(path, home.url).href);
      if (page && !pages.some((p) => p.url === page.url)) pages.push(page);
    }
    if (!sure && !isTheirSite(c, home.html, pages.map((p) => p.html))) continue;
    // Their own domain only: a page can show an agency's or a partner's address.
    const site = bareHost(new URL(home.url).hostname);
    for (const page of pages) {
      const found = hiringAddresses(pageText(page.html)).find((a) => {
        const at = a.email.split('@')[1];
        return at === site || at === host || site.endsWith(`.${at}`);
      });
      if (found) return { email: found.email, url: page.url };
    }
    return null;
  }
  return null;
}
