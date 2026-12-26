/** Finds the code a job site emailed for signing in or confirming an account. Never log inputs or outputs of these. */
import { htmlToText } from './security-code';

/** "co.uk", "com.sg" and the like: the site's own name is one label further left. */
const TWO_PART_ENDING = /(^|\.)(co|com|org|net|gov|ac|edu)\.[a-z]{2}$/;

/** The part of a host that belongs to one owner: careers.acme.co.uk gives acme.co.uk. */
export function ownDomain(host: string): string {
  const labels = host.toLowerCase().split('.').filter(Boolean);
  return labels.slice(TWO_PART_ENDING.test(host.toLowerCase()) ? -3 : -2).join('.');
}

/** Hiring systems that send mail from another domain than the one their career sites are on. */
const MAIL_DOMAINS: Record<string, string[]> = {
  'myworkdayjobs.com': ['myworkday.com', 'workday.com'],
  'myworkdaysite.com': ['myworkday.com', 'workday.com'],
  'taleo.net': ['oracle.com'],
  'oraclecloud.com': ['oracle.com'],
  'successfactors.eu': ['successfactors.com'],
  'sapsf.com': ['successfactors.com'],
};

/** Their mail opens far more than a job site, and some let anyone publish a page on their domain. The user types these codes. */
const NEVER = ['google.com', 'microsoft.com', 'live.com', 'office.com', 'sharepoint.com', 'apple.com', 'amazon.com', 'yahoo.com', 'github.com', 'facebook.com'];

/** Where a code for this site may come from. A code from anyone else is never used on it. */
export function mailDomainsFor(host: string): string[] {
  const own = ownDomain(host);
  if (NEVER.includes(own)) return [];
  return [own, ...(MAIL_DOMAINS[own] ?? [])];
}

/** `from` is the whole header: only the address counts, since anyone can write any name in front of it. */
export function sentBySite(from: string, host: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from.trim();
  const domain = /^[^\s@]+@([a-z0-9.-]+)$/i.exec(address)?.[1];
  return !!domain && mailDomainsFor(host).includes(ownDomain(domain));
}

const ABOUT_CODE = /\b(codes?|otp|passcode|one[- ]time (pass(word|code)|pin)|verification pin)\b/gi;
const NOT_BEFORE = /(?:[#©$€£₹+/.-]|\b(?:ref|reference|case|ticket|requisition|req|job|order|id|po box|zip|postal|area|country))[\s:.#-]*$/i;

/** Null when there is no code, or more than one number that could be it. */
export function extractSiteCode(subject: string, body: string): string | null {
  const text = `${subject}\n${/<\w+[^>]*>/.test(body) ? htmlToText(body) : body}`.replace(/https?:\/\/\S+/g, ' ');
  const near = new Set<string>();
  for (const m of text.matchAll(ABOUT_CODE)) {
    const from = Math.max(0, m.index - 80);
    const around = text.slice(from, m.index + m[0].length + 160);
    for (const t of around.matchAll(/(?<![\p{L}\p{N}])(\d{4,8}|\d{3}[ -]\d{3}|(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})(?![\p{L}\p{N}])/gu)) {
      const code = t[1]!;
      if (NOT_BEFORE.test(around.slice(0, t.index)) || /^[-/.]\d/.test(around.slice(t.index + code.length))) continue;
      if (/^(19|20)\d\d$/.test(code)) continue; // a year
      // Cut off by the edge of the window, so not the whole number.
      if (t.index === 0 && from > 0) continue;
      near.add(code.replace(/[ -]/g, ''));
    }
  }
  return near.size === 1 ? [...near][0]! : null;
}
