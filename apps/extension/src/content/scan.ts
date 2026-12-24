/**
 * LinkedIn results-list reader. Runs in the user's OWN logged-in background tab on a job-SEARCH page:
 *   wait for the list -> read the cards -> scroll a few times -> next page (up to maxPages) -> report.
 * It only ever reads the page and clicks pagination / "see more jobs" controls. It never opens a job page, never
 * clicks Easy Apply, and stops (reports `blocked`) on a captcha, a sign-in wall, an "unusual activity" notice, or a
 * page that has content but no recognisable job cards. Written against generic patterns (links to /jobs/view/<id>,
 * list items, badge text, pagination buttons by accessible name), not site code; it needs a live check against the
 * real site by the owner. No chrome.* usage here so it runs under jsdom.
 */
import type { ScanBlockReason, ScanCard, ScanDiag, ScanPageResult } from '../shared/types';
import { detectBlocker, randomPace } from './easy-apply';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const UNUSUAL_RE = /unusual activity|suspicious activity|too many requests|temporarily restricted|restricted your account|we.ve detected|automated (behavior|behaviour)/i;
const SIGN_IN_WALL_RE = /sign in to (view|see) (more )?jobs|join (now )?to (view|see|apply)|sign in or join|join linkedin to/i;
const NO_RESULTS_RE = /no (matching )?jobs? (found|match)|no results found|didn.t match any|couldn.t find any/i;
const EASY_APPLY_RE = /\beasy apply\b/i;
const POSTED_RE = /\b(\d+\s*(second|minute|hour|day|week|month)s?\s+ago|just now|today|yesterday)\b/i;
/** Card lines that are badges/status rather than title, company or location. */
const NOISE_RE =
  /^(easy apply|promoted|viewed|saved|new|actively (recruiting|hiring|reviewing( applicants)?)|be an early applicant|reposted.*|\d+\s+(applicants?|connections?|school alumni).*|dismiss.*|save|apply|\d+ (applicant|click).*|with verification|verified.*|you.d be a top applicant|\$.*|£.*|€.*)$/i;
/** Page chrome that must never be read as a company or location (header, nav, skip links, notification badge). */
export const CHROME_RE =
  /^(skip to (main )?content|\d+\+?\s+notifications?|notifications?|home|my network|jobs|messaging|me|for business|try premium.*|premium|linkedin|search|sign in|join now|help|settings|get the app|show all|see all|filters?|all filters|reset|clear all|set alert|job alert.*|easy apply|date posted|experience level|company|job type|\d+\s+results?|[\d,]+\+?\s+jobs?)$/i;
const JOB_HREF_RE = /\/jobs\/view\/(?:[A-Za-z0-9%_.-]*-)?(\d{6,15})(?:[/?#]|$)/;

export function jobIdFromHref(href: string): string | null {
  return JOB_HREF_RE.exec(href)?.[1] ?? null;
}

function absoluteHref(a: HTMLAnchorElement, doc: Document): string | null {
  const raw = a.getAttribute('href');
  if (!raw) return null;
  try {
    return new URL(raw, doc.defaultView?.location?.href || 'https://www.linkedin.com/').toString();
  } catch {
    return null;
  }
}

/** Distinct job ids of the links inside an element. */
function idsWithin(el: Element, doc: Document): Set<string> {
  const ids = new Set<string>();
  el.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"]').forEach((a) => {
    const id = jobIdFromHref(absoluteHref(a, doc) ?? '');
    if (id) ids.add(id);
  });
  return ids;
}

const CARD_ROOT = 'li, article, [role="listitem"], [data-job-id], [data-occludable-job-id], .job-card-container, .base-card';
const CARD_ROOT_SEL = '[data-occludable-job-id], [data-job-id], .job-card-container, .jobs-search-results__list-item, li.scaffold-layout__list-item';
/** A real card is a few lines of text. Anything bigger than this has grown into the page around it. */
const MAX_CARD_TEXT = 1200;
const MAX_CLIMB = 8;

/** The card around a job link: the nearest card-like ancestor, never beyond a few levels or one job's links. */
function cardFor(link: HTMLAnchorElement, id: string, doc: Document): HTMLElement {
  let best: HTMLElement = link;
  let steps = 0;
  for (let p = link.parentElement; p && p !== doc.body && steps < MAX_CLIMB; p = p.parentElement, steps++) {
    const ids = idsWithin(p, doc);
    if (ids.size > 1 || (ids.size === 1 && !ids.has(id))) break;
    if (norm(p.textContent).length > MAX_CARD_TEXT) break;
    best = p;
    if (p.matches(CARD_ROOT)) break;
  }
  return best;
}

/** A job id carried by a card element: data attributes, then any job link inside (view or currentJobId). */
function idOfRoot(root: Element, doc: Document): string | null {
  const attr = root.getAttribute('data-occludable-job-id') || root.getAttribute('data-job-id') || (root.querySelector('[data-job-id]') as HTMLElement | null)?.getAttribute('data-job-id');
  if (attr && /^\d{6,15}$/.test(attr)) return attr;
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const href = absoluteHref(a, doc) ?? '';
    const id = jobIdFromHref(href) ?? /[?&]currentJobId=(\d{6,15})/.exec(href)?.[1];
    if (id) return id;
  }
  return null;
}

/** A line that is a badge, a relative time or page chrome: never a title, company or location. */
const isBadge = (l: string) => NOISE_RE.test(l) || CHROME_RE.test(l) || POSTED_RE.test(l) || EASY_APPLY_RE.test(l);

const firstText = (root: Element, selectors: string[]): string => {
  for (const sel of selectors) {
    for (const el of Array.from(root.querySelectorAll(sel))) {
      const t = textLines(el).map(cleanTitle).find((x) => x && !isBadge(x));
      if (t) return t;
    }
  }
  return '';
};

/** Visible text lines of an element, in document order; consecutive duplicates (screen-reader copies) dropped. */
function textLines(el: Element): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = norm(n.textContent);
      if (t && out[out.length - 1] !== t) out.push(t);
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (/^(script|style|svg|template)$/i.test(e.tagName)) return;
    e.childNodes.forEach(walk);
  };
  walk(el);
  return out;
}

function cleanTitle(s: string): string {
  const t = norm(s).replace(/\s+with verification$/i, '');
  const half = Math.floor(t.length / 2);
  // "Engineer Engineer": visible + hidden copy joined in one text node.
  if (t.length > 6 && t.length % 2 === 1 && t[half] === ' ' && t.slice(0, half) === t.slice(half + 1)) return t.slice(0, half);
  return t;
}

/** Reads every recognisable job card on the page, one per job id. */
export function extractJobCards(doc: Document): ScanCard[] {
  const out = new Map<string, ScanCard>();

  const build = (id: string, card: HTMLElement, link: HTMLAnchorElement | null) => {
    if (out.has(id)) return;
    const overgrown = norm(card.textContent).length > MAX_CARD_TEXT;
    const lines = overgrown ? [] : textLines(card);
    const linkCandidates = link ? [link.getAttribute('aria-label') ?? '', textLines(link).join(' ')].map(cleanTitle) : [];
    // The job link's own name first (it is the title), then title-like markup, then the first plain line.
    const markedCompany = firstText(card, ['.artdeco-entity-lockup__subtitle', '[class*="primary-description"]', '[class*="company-name"]', '[class*="subtitle"]', 'h4']);
    const title =
      linkCandidates.find((x) => x && !isBadge(x) && x !== markedCompany) ||
      firstText(card, ['a.job-card-list__title', '[class*="job-card-list__title"]', '[class*="job-card-container__link"]', 'a[href*="/jobs/view/"] strong']) ||
      lines.map(cleanTitle).find((x) => x && !isBadge(x) && x !== markedCompany) ||
      '';
    if (!title) return;

    const rest = lines.filter((l) => cleanTitle(l) !== title && !isBadge(l));
    const company = markedCompany || rest[0] || '';
    const location =
      firstText(card, ['.job-card-container__metadata-wrapper', '[class*="metadata-item"]', '.artdeco-entity-lockup__caption', '[class*="location"]', '[class*="caption"]']) ||
      rest.find((l) => l !== company && l.length > 1) ||
      '';
    const place = location === title || isBadge(location) ? '' : location;
    const posted = lines.find((l) => POSTED_RE.test(l)) ?? card.querySelector('time')?.textContent ?? '';
    if (!company || CHROME_RE.test(company) || company === title) return; // not a usable card
    out.set(id, {
      externalId: id,
      title: title.slice(0, 300),
      company: company.slice(0, 200),
      location: place.slice(0, 200),
      url: `https://www.linkedin.com/jobs/view/${id}/`,
      isEasyApply: EASY_APPLY_RE.test(norm(card.textContent)) || !!card.querySelector('[aria-label*="Easy Apply" i]'),
      postedText: (POSTED_RE.exec(posted)?.[0] ?? '').slice(0, 100),
    });
  };

  // 1. Elements that are cards by their own markup (data attributes / card classes), whatever their links look like.
  doc.querySelectorAll<HTMLElement>(CARD_ROOT_SEL).forEach((root) => {
    const id = idOfRoot(root, doc);
    if (!id || out.has(id)) return;
    const link = root.querySelector<HTMLAnchorElement>('a[href*="/jobs/view/"], a[href*="currentJobId="]');
    build(id, root, link);
  });
  // 2. Any remaining job link: its nearest card-like ancestor (bounded).
  doc.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"]').forEach((a) => {
    const href = absoluteHref(a, doc);
    const id = href ? jobIdFromHref(href) : null;
    if (!id || out.has(id)) return;
    build(id, cardFor(a, id, doc), a);
  });
  return [...out.values()];
}

// ---------------------------------------------------------------- embedded data

const JOB_URN_RE = /(?:jobPosting|jobPostingCard|fsd_jobPosting)[:(]+(\d{6,15})/;
const MAX_EMBEDDED_TEXT = 2 * 1024 * 1024;
const MAX_WALK_DEPTH = 12;
const MAX_WALK_NODES = 200_000;

const str = (v: unknown): string => (typeof v === 'string' ? norm(v) : '');
const textOf = (v: any): string => str(v?.text?.text ?? v?.text ?? v);

function embeddedId(o: Record<string, unknown>): string | null {
  for (const k of ['jobPostingUrn', 'entityUrn', '*jobPosting', 'preDashNormalizedJobPostingUrn']) {
    const m = JOB_URN_RE.exec(str(o[k]));
    if (m) return m[1];
  }
  return null;
}

/**
 * Job postings that LinkedIn embeds as JSON inside <code> elements on a full page load (API responses, usually hidden).
 * Reads data only; never throws. Same card shape as `extractJobCards`.
 */
export function extractEmbeddedJobs(doc: Document, easyApplyFilter = false): ScanCard[] {
  const out = new Map<string, ScanCard>();
  let visited = 0;

  const take = (o: Record<string, unknown>) => {
    const title = typeof o.jobPostingTitle === 'string' ? str(o.jobPostingTitle) : typeof o.title === 'string' && o.jobPostingUrn ? str(o.title) : '';
    if (!title || CHROME_RE.test(title)) return;
    const id = embeddedId(o);
    if (!id) return;
    const company = str((o.primaryDescription as any)?.text) || str(o.companyName);
    if (company && CHROME_RE.test(company)) return;
    const location = str((o.secondaryDescription as any)?.text) || str(o.formattedLocation);
    const footer = Array.isArray(o.footerItems) ? (o.footerItems as any[]) : [];
    const easy = easyApplyFilter || footer.some((f) => f?.type === 'EASY_APPLY_TEXT' || EASY_APPLY_RE.test(textOf(f)));
    const prev = out.get(id);
    if (prev) {
      // The same posting often appears twice (card + detail): keep the first, fill what it lacked.
      if (!prev.company && company) prev.company = company.slice(0, 200);
      if (!prev.location && location) prev.location = location.slice(0, 200);
      prev.isEasyApply = prev.isEasyApply || easy;
      return;
    }
    out.set(id, {
      externalId: id,
      title: title.slice(0, 300),
      company: company.slice(0, 200),
      location: location.slice(0, 200),
      url: `https://www.linkedin.com/jobs/view/${id}/`,
      isEasyApply: easy,
      postedText: '',
    });
  };

  doc.querySelectorAll('code').forEach((el) => {
    const text = (el.textContent ?? '').trim();
    if (!text || text.length > MAX_EMBEDDED_TEXT || (text[0] !== '{' && text[0] !== '[')) return;
    let root: unknown;
    try {
      root = JSON.parse(text);
    } catch {
      return;
    }
    const stack: [unknown, number][] = [[root, 0]];
    while (stack.length && visited < MAX_WALK_NODES) {
      const [node, depth] = stack.pop()!;
      if (!node || typeof node !== 'object') continue;
      visited++;
      if (Array.isArray(node)) {
        if (depth < MAX_WALK_DEPTH) for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], depth + 1]);
        continue;
      }
      const o = node as Record<string, unknown>;
      take(o);
      if (depth < MAX_WALK_DEPTH) for (const v of Object.values(o)) if (v && typeof v === 'object') stack.push([v, depth + 1]);
    }
  });
  return [...out.values()];
}

/** DOM cards win over embedded ones for the same id; an embedded card only fills what the DOM card left empty. */
export function mergeCards(dom: ScanCard[], embedded: ScanCard[]): ScanCard[] {
  const out = new Map<string, ScanCard>(dom.map((c) => [c.externalId, { ...c }]));
  for (const e of embedded) {
    const d = out.get(e.externalId);
    if (!d) out.set(e.externalId, { ...e });
    else {
      if (!d.company && e.company) d.company = e.company;
      if (!d.location && e.location) d.location = e.location;
    }
  }
  return [...out.values()];
}

/** A sign-in wall, a security check, or an "unusual activity" notice: always a stop, never retried. */
export function detectScanBlocker(doc: Document): Exclude<ScanBlockReason, 'no_cards'> | null {
  const b = detectBlocker(doc);
  if (b) return b;
  const text = norm(doc.body?.textContent).slice(0, 6000);
  if (UNUSUAL_RE.test(text)) return 'unusual_activity';
  if (SIGN_IN_WALL_RE.test(text) || doc.querySelector('input[name="session_key"]')) return 'login_wall';
  return null;
}

const bodyLength = (doc: Document) => norm(doc.body?.textContent).length;
/** The page has real content (not still loading / blank). */
export const pageHasContent = (doc: Document) => bodyLength(doc) > 300;
export const looksEmptyResults = (doc: Document) => NO_RESULTS_RE.test(norm(doc.body?.textContent).slice(0, 6000));

function isVisible(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).hidden) return false;
    const cs = view?.getComputedStyle(n);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
  }
  return true;
}

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
const NEXT_RE = /^(view )?next( page)?$/i;
const MORE_RE = /^(see|show|load) more( jobs| results)?$/i;

/**
 * The one control the scanner may click to get more results: a "Next" pagination button, the page number after the
 * current one, or a "See more jobs" button. Anything else (cards, Easy Apply, filters) is never clicked. A link must
 * stay on LinkedIn's job-search pages.
 */
export function findNextControl(doc: Document): HTMLElement | null {
  const controls = Array.from(doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')).filter((c) => isVisible(c) && !isDisabled(c));
  const safe = (c: HTMLElement) => {
    if (c.tagName !== 'A') return true;
    const href = c.getAttribute('href');
    if (!href || href.startsWith('#')) return true;
    try {
      const u = new URL(href, doc.defaultView?.location?.href || 'https://www.linkedin.com/');
      return /(^|\.)linkedin\.com$/i.test(u.hostname) && /^\/jobs\/(search|collections)/.test(u.pathname);
    } catch {
      return false;
    }
  };
  const name = (c: HTMLElement) => norm(c.getAttribute('aria-label')) || norm(c.textContent);
  const next = controls.find((c) => NEXT_RE.test(name(c)) && safe(c));
  if (next) return next;
  const more = controls.find((c) => MORE_RE.test(norm(c.textContent)) && safe(c));
  if (more) return more;
  const current = doc.querySelector('[aria-current="true"], [aria-current="page"]');
  const li = current?.closest('li');
  const sib = li?.nextElementSibling?.querySelector<HTMLElement>('button, a, [role="button"]');
  if (sib && /^\d{1,3}$/.test(norm(sib.textContent)) && !isDisabled(sib) && safe(sib)) return sib;
  return null;
}

export interface ScanDeps {
  maxPages: number;
  /** The search URL already filters on Easy Apply: embedded cards count as Easy Apply (DOM cards still say so themselves). */
  easyApplyFilter?: boolean;
  /** Scrolls of the list per page. */
  maxScrolls?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Human-like pause (random 1-3 s) before an action. */
  pace?: () => Promise<void>;
  polls?: number;
  pollMs?: number;
  /** Scrolls the results list down one step. Overridable in tests. */
  scrollStep?: (doc: Document) => void;
}

/** Cards the list has laid out but not filled yet (virtualised list): they fill in once scrolled into view. */
function placeholders(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>('[data-occludable-job-id]')).filter((el) => norm(el.textContent).length < 5);
}

function defaultScroll(doc: Document) {
  const empty = placeholders(doc)[0];
  if (empty?.scrollIntoView) {
    try {
      empty.scrollIntoView({ block: 'center' });
      return;
    } catch {
      /* fall through to a plain scroll */
    }
  }
  const link = doc.querySelector(`${CARD_ROOT_SEL}, a[href*="/jobs/view/"], a[href*="currentJobId="]`);
  const view = doc.defaultView;
  for (let p = link?.parentElement ?? null; p && p !== doc.body; p = p.parentElement) {
    const cs = view?.getComputedStyle(p);
    if (cs && /(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 20) {
      p.scrollTop += Math.max(200, Math.round(p.clientHeight * 0.8));
      return;
    }
  }
  try {
    view?.scrollBy?.(0, Math.max(300, Math.round((view.innerHeight || 800) * 0.8)));
  } catch {
    /* jsdom: not implemented */
  }
}

/** Runs one search: all pages, a few scrolls each. Never throws; reports why it stopped. */
export async function scanSearchPages(doc: Document, deps: ScanDeps): Promise<ScanPageResult> {
  const sleep = deps.sleep ?? realSleep;
  const pace = deps.pace ?? (() => randomPace());
  const pollMs = deps.pollMs ?? 500;
  const polls = deps.polls ?? 30;
  const maxScrolls = deps.maxScrolls ?? 15;
  const scroll = deps.scrollStep ?? defaultScroll;
  const all = new Map<string, ScanCard>();
  let pages = 0;
  let scrolls = 0;
  let domCount = 0;
  let embeddedCount = 0;
  let embeddedCache: ScanCard[] = [];
  const diag = (): ScanDiag => ({
    visibility: String(doc.visibilityState ?? ''),
    domCards: domCount,
    embeddedCards: embeddedCount,
    placeholders: placeholders(doc).length,
    occludableIds: doc.querySelectorAll('[data-occludable-job-id]').length,
    scrolls,
    path: String(doc.defaultView?.location?.pathname ?? '').slice(0, 100),
  });
  const done = (): Extract<ScanPageResult, { status: 'ok' }> => ({ status: 'ok', cards: [...all.values()], pages, diag: diag() });
  const stop = (reason: ScanBlockReason): ScanPageResult => ({ status: 'blocked', reason, cards: [...all.values()], pages, diag: diag() });
  /** Everything readable right now: DOM cards merged with the page's embedded data. */
  const read = (): ScanCard[] => {
    const dom = extractJobCards(doc);
    if (!embeddedCache.length) embeddedCache = extractEmbeddedJobs(doc, !!deps.easyApplyFilter);
    domCount = dom.length;
    embeddedCount = embeddedCache.length;
    return mergeCards(dom, embeddedCache);
  };
  const keep = () => mergeCards([...all.values()], read()).forEach((c) => all.set(c.externalId, c));

  // Wait for the list (or for something that tells us to stop).
  for (let i = 0; i < polls; i++) {
    const b = detectScanBlocker(doc);
    if (b) return stop(b);
    if (read().length || looksEmptyResults(doc)) break;
    await sleep(pollMs);
  }
  for (let page = 0; page < Math.max(1, deps.maxPages); page++) {
    const b = detectScanBlocker(doc);
    if (b) return stop(b);
    const before = read();
    if (!before.length) {
      if (looksEmptyResults(doc)) return page === 0 ? { ...done(), empty: true } : done();
      return pageHasContent(doc) ? stop('no_cards') : { status: 'timeout', cards: [...all.values()], pages, diag: diag() };
    }
    pages++;
    mergeCards([...all.values()], before).forEach((c) => all.set(c.externalId, c));

    // Scroll the list so lazily rendered cards appear (LinkedIn fills only the cards near the viewport). Stop once a
    // few scrolls in a row bring nothing new and no laid-out card is still empty.
    let idle = 0;
    for (let s = 0; s < maxScrolls; s++) {
      await pace();
      scroll(doc);
      scrolls++;
      await sleep(pollMs);
      const w = detectScanBlocker(doc);
      if (w) return stop(w);
      const had = all.size;
      keep();
      idle = all.size > had ? 0 : idle + 1;
      if (idle >= 3 && !placeholders(doc).length) break;
    }
    if (page + 1 >= deps.maxPages) break;

    const next = findNextControl(doc);
    if (!next) break;
    const seenIds = new Set(all.keys());
    await pace();
    next.click();
    let changed = false;
    for (let i = 0; i < polls && !changed; i++) {
      await sleep(pollMs);
      const w = detectScanBlocker(doc);
      if (w) return stop(w);
      changed = read().some((c) => !seenIds.has(c.externalId));
    }
    if (!changed) break; // the click did nothing new: do not click again
    keep();
  }
  keep();
  return done();
}
