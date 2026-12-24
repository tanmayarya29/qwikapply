/** The plain address of the LinkedIn job the page shows, or null when the page is not showing one job. */
export function linkedInJobUrl(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/(^|\.)linkedin\.com$/i.test(u.hostname) || !u.pathname.startsWith('/jobs')) return null;
  const id = /^\/jobs\/view\/(?:[^/]*?-)?(\d{6,20})\/?$/.exec(u.pathname)?.[1] ?? /^\d{6,20}$/.exec(u.searchParams.get('currentJobId') ?? '')?.[0];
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

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (text: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(word.trim())}(?![\\p{L}\\p{N}_])`, 'iu').test(text);

/** Why the job does not pass the user's keyword lists, or null when it does. */
export function keywordProblem(text: string, rules: { excludeKeywords: string[]; includeKeywords: string[] }): string | null {
  const bad = rules.excludeKeywords.find((k) => hasWord(text, k));
  if (bad) return `it mentions “${bad}”, which is on your list of words to avoid`;
  if (rules.includeKeywords.length && !rules.includeKeywords.some((k) => hasWord(text, k))) return 'it mentions none of your must-have words';
  return null;
}
