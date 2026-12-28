/**
 * The jobs in the LinkedIn search results the user has open, and which one "Fill next job" goes to. Reads only what is on
 * the page, and nothing of it leaves the browser. No chrome.* usage, so it runs under jsdom.
 */
import { checkEligibility } from '../shared/eligibility';
import { keywordProblem } from '../shared/linkedin';
import { roleFit } from '../shared/rules';
import type { NextJobRules } from '../shared/types';

export interface JobCard {
  id: string;
  title: string;
  company: string;
  /** Such as "Pune (Hybrid)". */
  location: string;
  applied: boolean;
  easyApply: boolean;
  el: HTMLElement;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const KEY = 'job-card-component-ref-';

export function readCards(doc: Document): JobCard[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(`[role="button"][componentkey^="${KEY}"]`)).flatMap((el) => {
    const id = /^\d{6,20}$/.exec(el.getAttribute('componentkey')!.slice(KEY.length))?.[0];
    const lines = Array.from(el.querySelectorAll('p'));
    if (!id || !lines.length) return [];
    // The title is there twice: for screen readers ("Selected, Engineer (Verified job)") and as drawn.
    const drawn = lines[0].querySelector('[aria-hidden="true"]') ?? lines[0];
    return [{
      id,
      title: norm(drawn.textContent),
      company: norm(lines[1]?.textContent),
      location: norm(lines[2]?.textContent),
      applied: lines.some((p) => /^applied\b/i.test(norm(p.textContent))),
      easyApply: lines.some((p) => /^easy apply$/i.test(norm(p.textContent))),
      el,
    }];
  });
}

export const jobUrl = (id: string) => `https://www.linkedin.com/jobs/view/${id}/`;

/** The first job on the list in the user's role that is not opened, not applied to, and not against their rules. */
export function nextCard(cards: JobCard[], by: NextJobRules, here: string | null): JobCard | null {
  const recent = new Set(by.recentCompanies.map((c) => norm(c).toLowerCase()));
  return (
    cards.find((c) => {
      if (!(c.easyApply || by.anySite) || c.applied || jobUrl(c.id) === here || by.opened.includes(jobUrl(c.id))) return false;
      if (recent.has(c.company.toLowerCase())) return false;
      if (by.roles.length && roleFit(c.title, by.roles) < 1) return false;
      if (!by.rules) return true;
      return checkEligibility({ title: c.title, description: '' }, by.rules).eligible && !keywordProblem(c.title, { ...by.rules, includeKeywords: [] });
    }) ?? null
  );
}

/** The list's own button to its next page of results. */
export function nextPage(doc: Document): HTMLElement | null {
  return Array.from(doc.querySelectorAll<HTMLButtonElement>('button')).find((b) => !b.disabled && !b.closest('dialog, [role="dialog"]') && /^next$/i.test(norm(b.textContent))) ?? null;
}

/** On LinkedIn's jobs page: where "Show all" leads for each list made for the user, such as "Jobs based on your preferences". */
export function pickLists(doc: Document): string[] {
  const urls = Array.from(doc.querySelectorAll<HTMLAnchorElement>('main a[href]')).flatMap((a) => {
    if (!/^show all\b/i.test(norm(a.textContent))) return [];
    try {
      const u = new URL(a.href);
      if (u.protocol !== 'https:' || u.hostname !== 'www.linkedin.com') return [];
      if (/\/404(?:\/|$)/.test(u.pathname)) return [];
      return /\/jobs\/(?:search-results|collections)\//.test(u.pathname) ? [u.href] : [];
    } catch {
      return [];
    }
  });
  return [...new Set(urls)];
}
