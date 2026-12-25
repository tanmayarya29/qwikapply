/** The plain address of the LinkedIn job the page shows, or null when the page is not showing one job. */
export function linkedInJobUrl(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/(^|\.)linkedin\.com$/i.test(u.hostname) || !u.pathname.startsWith('/jobs')) return null;
  const id = /^\/jobs\/view\/(?:[^/]*?-)?(\d{6,20})(?:\/apply)?\/?$/.exec(u.pathname)?.[1] ?? /^\d{6,20}$/.exec(u.searchParams.get('currentJobId') ?? '')?.[0];
  return id ? `https://www.linkedin.com/jobs/view/${id}/` : null;
}

/** Title and company from the Easy Apply button's label ("Easy Apply to X at Y"), else from the tab title ("X | Y | LinkedIn"). */
export function jobNames(buttonLabel: string, tabTitle: string): { title?: string; company?: string } {
  const m = /^easy apply to (.+) at (.+)$/i.exec(buttonLabel.trim());
  if (m) return { title: m[1].trim(), company: m[2].trim() };
  const parts = tabTitle.replace(/^\(\d+\+?\)\s*/, '').split('|').map((s) => s.trim());
  if (parts.length === 3 && /^linkedin$/i.test(parts[2])) return { title: parts[0], company: parts[1] };
  return {};
}

/** Where a LinkedIn "Apply" link leads, when that is another site. LinkedIn sends those through its own /safety/go page. */
export function companyApplyUrl(href: string | null | undefined): string | null {
  try {
    const link = new URL(href ?? '');
    const u = isLinkedIn(link.href) && /^\/(safety\/go|redir\/redirect)\/?$/.test(link.pathname) ? new URL(link.searchParams.get('url') ?? '') : link;
    return u.protocol === 'https:' && !/(^|\.)linkedin\.com$/i.test(u.hostname) && u.href.length <= 2048 ? u.href : null;
  } catch {
    return null;
  }
}

export const LINKEDIN_ORIGINS = ['https://www.linkedin.com/*'];
export const isLinkedIn = (href: string | undefined) => !!href && /^https:\/\/www\.linkedin\.com\//i.test(href);

/**
 * Whether the user is signed in to LinkedIn, going by the page they have open: its address and whether it offers
 * "Sign in" or the member menu. Reads no names, messages or cookies. null when the page does not tell yet. Once it has
 * `settled`, a full page that offers no "Sign in" is a member's: LinkedIn shows guests that link everywhere.
 */
export function signInState(doc: Document, href: string, settled = false): 'signed_in' | 'signed_out' | null {
  const path = new URL(href).pathname;
  if (/^\/(login|authwall|uas\/login|signup|checkpoint\/lg)(\/|$)/i.test(path)) return 'signed_out';
  const has = (sel: string) => !!doc.querySelector(sel);
  if (has('a[href*="/mynetwork"], a[href*="/messaging"], a[href*="/notifications"], a[href*="/m/logout"], #global-nav')) return 'signed_in';
  if (has('a[href*="/login"], a[href*="/signup"], input[type="password"]')) return 'signed_out';
  // Guests are sent away from these.
  if (/^\/(feed|mynetwork|messaging|notifications)(\/|$)/i.test(path)) return 'signed_in';
  return settled && doc.querySelectorAll('a[href], button').length >= 5 ? 'signed_in' : null;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(word.trim())}(?![\\p{L}\\p{N}_])`, 'iu').test(text);

/** Why the job does not pass the user's keyword lists, or null when it does. */
export function keywordProblem(text: string, rules: { excludeKeywords: string[]; includeKeywords: string[] }): string | null {
  const bad = rules.excludeKeywords.find((k) => hasWord(text, k));
  if (bad) return `it mentions “${bad}”, which is on your list of words to avoid`;
  if (rules.includeKeywords.length && !rules.includeKeywords.some((k) => hasWord(text, k))) return 'it mentions none of your must-have words';
  return null;
}
