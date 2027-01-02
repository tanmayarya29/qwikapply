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
  jobs: { title: string; description: string; location?: string | null }[];
}
export type ReadPage = (url: string) => Promise<{ url: string; html: string } | null>;

const PATHS = ['/careers', '/contact', '/jobs', '/contact-us'];
/** Pages the site itself links to that can hold the address. */
const LINK = /career|jobs?\b|join|contact|hiring|work-with/i;
const MAX_PAGES = 9;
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

/** Whether robots.txt leaves a path open to us. As in the standard, * stands for anything and the longest rule decides. */
export function robotsAllow(robots: string, path: string): boolean {
  const rules: { allow: boolean; path: string }[] = [];
  let ours = false;
  let inAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|disallow|allow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'user-agent') {
      const matches = value === '*' || value.toLowerCase() === AGENT.toLowerCase();
      ours = inAgents ? ours || matches : matches;
      inAgents = true;
    } else {
      inAgents = false;
      if (ours && value) rules.push({ allow: field === 'allow', path: value });
    }
  }
  const fits = (rule: string) => {
    const end = rule.endsWith('$');
    const parts = (end ? rule.slice(0, -1) : rule).split(/\*+/);
    if (!path.startsWith(parts[0])) return false;
    let at = parts[0].length;
    for (const part of parts.slice(1)) {
      const i = path.indexOf(part, at);
      if (i < 0) return false;
      at = i + part.length;
    }
    return !end || parts[parts.length - 1] === '' || (parts.length > 1 ? path.endsWith(parts[parts.length - 1]) : path === parts[0]);
  };
  const best = rules.filter((r) => fits(r.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return !best || best.allow;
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

const CITY_NAMES: Record<string, string[]> = { bengaluru: ['bangalore'], bangalore: ['bengaluru'], gurugram: ['gurgaon'], gurgaon: ['gurugram'], mumbai: ['bombay'], chennai: ['madras'], pune: [], noida: [], hyderabad: [] };
/** The cities the jobs are in, and India itself for a name long enough not to be shared by many. "Remote" says nothing. */
function citiesOf(c: CompanyToFind): string[] {
  const first = c.jobs.flatMap((j) => (j.location ?? '').split(/[,/|;()]| - /).map(norm)).filter((w) => w in CITY_NAMES);
  const inIndia = first.length > 0 || c.jobs.some((j) => /\bindia\b/i.test(j.location ?? ''));
  const long = (companyKeys(c.name)?.key.replace(/ /g, '').length ?? 0) >= 7;
  return [...new Set([...first.flatMap((w) => [w, ...CITY_NAMES[w]]), ...(inIndia && long ? ['india'] : [])])];
}

/** Links on a page to others of the same site, as a visitor would follow them. */
export function pagesLinked(page: { url: string; html: string }): string[] {
  const site = bareHost(new URL(page.url).hostname);
  const out = new Set<string>();
  for (const [, href] of page.html.matchAll(/<a\b[^>]*href=["']([^"'#]+)/gi)) {
    try {
      const u = new URL(href.replace(/&amp;/g, '&'), page.url);
      if (u.protocol === 'https:' && bareHost(u.hostname) === site && LINK.test(u.pathname)) out.add(u.origin + u.pathname);
    } catch {
      /* not an address */
    }
  }
  return [...out];
}

/** The name in a host: "acme" in www.acme.co.in. */
const nameIn = (host: string) => host.replace(/(\.(?:co|com|org|net))?\.[a-z]{2,}$/, '').split('.').pop()!;

/** Two companies can share a name: the site has to name this one and carry its job, its job board, or the city the job is in. */
export function isTheirSite(c: CompanyToFind, home: string, pages: string[]): boolean {
  const key = companyKeys(c.name)?.key;
  const heads = [/<title[^>]*>([^<]*)/i, /property=["']og:site_name["'][^>]*content=["']([^"']*)/i].map((re) => norm(re.exec(home)?.[1] ?? ''));
  if (!key || !heads.some((h) => ` ${h} `.includes(` ${key} `))) return false;
  const all = pages.join('\n');
  if (c.boardToken && new RegExp(`(?:greenhouse\\.io|lever\\.co|ashbyhq\\.com|workable\\.com|smartrecruiters\\.com)/(?:[^"'\\s]*[/=])?${c.boardToken.replace(/[^\w-]/g, '')}\\b`, 'i').test(all)) return true;
  const text = ` ${norm(pageText(all))} `;
  return c.jobs.some((j) => norm(j.title).split(' ').length > 1 && text.includes(` ${norm(j.title)} `)) || citiesOf(c).some((city) => text.includes(` ${city} `));
}

export async function findHiringAddress(c: CompanyToFind, read: ReadPage = readPublicPage, pause = () => new Promise<void>((r) => setTimeout(r, 1000))): Promise<{ email: string; url: string } | null> {
  for (const { host, sure } of sitesToTry(c)) {
    const robots = await read(`https://${host}/robots.txt`);
    const rules = robots && !/<html/i.test(robots.html) ? robots.html : '';
    const open = (path: string) => robotsAllow(rules, path);
    if (!open('/')) continue;
    const home = await read(`https://${host}/`);
    if (!home) continue;
    const pages = [home];
    const seen = new Set<string>();
    const paths = PATHS.map((p) => new URL(p, home.url).href);
    for (let todo = [...pagesLinked(home), ...paths]; todo.length && pages.length < MAX_PAGES && seen.size < MAX_PAGES + 4; ) {
      const next = todo.shift()!;
      const key = next.replace(/\/$/, '');
      if (seen.has(key) || !open(new URL(next).pathname)) continue;
      seen.add(key);
      await pause();
      const page = await read(next);
      if (!page || pages.some((p) => p.url === page.url)) continue;
      pages.push(page);
      // A careers page often links to the one with the address.
      if (pages.length < 4) todo = [...todo, ...pagesLinked(page)];
    }
    if (!sure && !isTheirSite(c, home.html, pages.map((p) => p.html))) continue;
    // Their own domain only: a page can show an agency's or a partner's address.
    const site = bareHost(new URL(home.url).hostname);
    for (const page of pages) {
      const found = hiringAddresses(pageText(page.html)).find((a) => {
        const at = a.email.split('@')[1];
        return at === site || at === host || site.endsWith(`.${at}`) || (nameIn(at).length > 3 && nameIn(at) === nameIn(site));
      });
      if (found) return { email: found.email, url: page.url };
    }
    return null;
  }
  return null;
}
