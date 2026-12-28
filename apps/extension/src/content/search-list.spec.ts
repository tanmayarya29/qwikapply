import { beforeEach, describe, expect, it } from 'vitest';
import type { NextJobRules } from '../shared/types';
import { jobUrl, nextCard, nextPage, pickLists, readCards } from './search-list';

/** Same shape as LinkedIn's results list in December 2026, with made-up jobs. */
const card = (id: number, title: string, company: string, state = '') =>
  `<div role="button" tabindex="0" componentkey="job-card-component-ref-${id}"><div componentkey="job-card-component-ref-${id}">
     <p><span>${title} (Verified job)</span><span aria-hidden="true">${title}<span> </span></span></p><p>${company}</p><p>Pune (Hybrid)</p>
     <button aria-label="Dismiss ${title} job"></button>${state ? `<p>${state}</p>` : ''}<div><p>Easy Apply</p></div></div></div>`;
const by = (o: Partial<NextJobRules> = {}): NextJobRules => ({ opened: [], roles: ['Software Engineer'], recentCompanies: [], rules: null, ...o });

beforeEach(() => {
  document.body.innerHTML = [
    card(4000000001, 'Sales Manager', 'A'), card(4000000002, 'Software Engineer', 'B', 'Applied'), card(4000000003, 'Software Engineer', 'Recent'),
    card(4000000004, 'Software Engineer', 'D', 'Viewed'), card(4000000005, 'Senior Software Engineer', 'E'),
  ].join('') + '<button>Next</button><dialog open><button>Next</button></dialog>';
});

describe('the next job', () => {
  it('reads each result once', () => {
    const cards = readCards(document);
    expect(cards.map((c) => c.id)).toEqual(['4000000001', '4000000002', '4000000003', '4000000004', '4000000005']);
    expect(cards[1]).toMatchObject({ title: 'Software Engineer', company: 'B', applied: true, easyApply: true });
  });
  it('passes by other roles, jobs applied to or opened, companies applied to recently, and words to avoid', () => {
    const next = (o: Partial<NextJobRules>, here: string | null = null) => nextCard(readCards(document), by(o), here)?.id;
    expect(next({ recentCompanies: ['recent'] })).toBe('4000000004');
    expect(next({ recentCompanies: ['Recent'] }, jobUrl('4000000004'))).toBe('4000000005');
    expect(next({ recentCompanies: ['Recent'], opened: [jobUrl('4000000004'), jobUrl('4000000005')] })).toBeUndefined();
    const rules = { excludeKeywords: ['senior'], includeKeywords: ['rust'], maxYearsRequired: null, graduationYears: [] };
    expect(next({ recentCompanies: ['Recent'], opened: [jobUrl('4000000004')], rules })).toBeUndefined();
  });
  it('takes jobs with a form elsewhere only for the tab that works by itself', () => {
    document.querySelectorAll('[componentkey="job-card-component-ref-4000000004"] div > p').forEach((p) => p.textContent === 'Easy Apply' && p.remove());
    const opened = [jobUrl('4000000003')];
    expect(nextCard(readCards(document), by({ opened }), null)?.id).toBe('4000000005');
    expect(nextCard(readCards(document), by({ opened, anySite: true }), null)).toMatchObject({ id: '4000000004', location: 'Pune (Hybrid)' });
  });
  it('finds the lists LinkedIn made for the user', () => {
    document.body.innerHTML = '<main><a href="https://www.linkedin.com/jobs/search-results/?a=1">Show all</a><a href="https://www.linkedin.com/jobs/collections/recommended/?a=2">Show all</a><a href="https://www.linkedin.com/404/">Show all</a><a href="https://www.linkedin.com/feed/">Show all</a><a href="https://www.linkedin.com/jobs/search-results/?a=3">Engineer</a></main>';
    expect(pickLists(document).map((u) => u.slice(-1))).toEqual(['1', '2']);
  });
  it('finds the list’s Next, not the form’s', () => expect(nextPage(document)?.closest('dialog')).toBeNull());
});
