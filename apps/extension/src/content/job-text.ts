/**
 * Reads the job description text that is already visible on the open job page (never opens another page).
 * Generic: the block under an "About the job" heading, else the biggest block whose class/id says "description" or "job details", else the biggest article/main.
 * Any open dialog (the apply modal) is left out. No chrome.* usage here so it runs under jsdom.
 */
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export const MAX_DESCRIPTION_CHARS = 20_000;

const DESCRIPTION_SELECTOR = [
  '[class*="description" i]', '[id*="description" i]', '[class*="job-details" i]', '[id*="job-details" i]',
  '[data-testid*="description" i]', '[data-test*="description" i]', '[itemprop="description"]',
].join(', ');
const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"], dialog';

function textWithoutDialogs(el: Element): string {
  if (!el.querySelector(MODAL_SELECTOR)) return norm(el.textContent);
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll(`${MODAL_SELECTOR}, script, style`).forEach((n) => n.remove());
  return norm(copy.textContent);
}

function biggest(doc: Document, selector: string): string {
  let best = '';
  doc.querySelectorAll(selector).forEach((el) => {
    if (el.closest(MODAL_SELECTOR)) return;
    const t = textWithoutDialogs(el);
    if (t.length > best.length) best = t;
  });
  return best;
}

/** The block that "About the job" heads. A search page has a whole list of other jobs beside it, which must not count. */
function underHeading(doc: Document): string {
  const heading = Array.from(doc.querySelectorAll('h1, h2, h3')).find((h) => /^about the (job|role)$/i.test(norm(h.textContent)) && !h.closest(MODAL_SELECTOR));
  for (let el = heading?.parentElement; el && !el.matches('main, body'); el = el.parentElement) {
    const text = textWithoutDialogs(el);
    if (text.length >= 200) return text;
  }
  return '';
}

/** The description text of the job page, or '' when nothing recognisable is there. */
export function readJobDescription(doc: Document): string {
  let text = underHeading(doc) || biggest(doc, DESCRIPTION_SELECTOR);
  if (text.length < 80) text = biggest(doc, 'article, main, [role="main"]');
  return text.length < 80 ? '' : text.slice(0, MAX_DESCRIPTION_CHARS);
}
