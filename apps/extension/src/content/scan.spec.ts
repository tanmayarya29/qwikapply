import { describe, it, expect, beforeEach } from 'vitest';
import { shouldRetryRelaxed } from '../shared/scan';
import { detectScanBlocker, extractEmbeddedJobs, extractJobCards, mergeCards, findNextControl, jobIdFromHref, scanSearchPages } from './scan';

/**
 * Local fixtures built from generic patterns of a job-search results page: a list of <li> cards, each with a link to
 * /jobs/view/<id>, a title, company and location lines, optional badge text ("Easy Apply", "Promoted"), a relative
 * posted time, and a pagination nav. Not copied from any site.
 */
interface Job { id: string; title: string; company: string; location: string; easy?: boolean; promoted?: boolean; posted?: string; slug?: boolean }
const J = (n: number, o: Partial<Job> = {}): Job => ({ id: String(3900000000 + n), title: `Engineer ${n}`, company: `Company ${n}`, location: 'Berlin, Germany', easy: true, posted: '2 days ago', ...o });

const cardHtml = (j: Job) => `
  <li class="card" data-job-id="${j.id}">
    <div class="body">
      <a class="title" href="${j.slug ? `/jobs/view/${j.title.toLowerCase().replace(/\W+/g, '-')}-at-x-${j.id}` : `/jobs/view/${j.id}/`}?trk=public&refId=zz" aria-label="${j.title}">
        <span aria-hidden="true">${j.title}</span><span class="sr-only">${j.title}</span>
      </a>
      <div class="sub"><span>${j.company}</span></div>
      <div class="loc"><span>${j.location}</span></div>
      ${j.promoted ? '<span>Promoted</span>' : ''}
      ${j.easy ? '<span class="badge"><svg></svg> Easy Apply</span>' : ''}
      <time>${j.posted ?? ''}</time>
      <button aria-label="Dismiss ${j.title} job">x</button>
    </div>
  </li>`;

const header = '<header><a href="/feed/">Home</a><a href="/jobs/">Jobs</a><input placeholder="Search" /></header>';
const filler = '<p>' + 'Jobs matching your search. '.repeat(20) + '</p>';

interface Fx { clicks: string[]; page: () => number }
function mountList(pages: Job[][], opts: { nav?: 'next' | 'numbers' | 'more' | 'none' } = {}): Fx {
  const fx: Fx = { clicks: [], page: () => idx };
  let idx = 0;
  const nav = opts.nav ?? 'next';
  const render = () => {
    const navHtml =
      nav === 'next' ? `<nav><button id="next" aria-label="View next page">Next</button></nav>`
      : nav === 'numbers' ? `<nav><ul>${pages.map((_, i) => `<li ${i === idx ? 'aria-current="true"' : ''}><button class="pg" data-i="${i}">${i + 1}</button></li>`).join('')}</ul></nav>`
      : nav === 'more' ? `<button id="more">See more jobs</button>` : '';
    document.body.innerHTML = `${header}<main>${filler}<ul class="results">${pages[idx].map(cardHtml).join('')}</ul>${navHtml}</main>`;
    document.querySelectorAll('.card a, .card button').forEach((e) => e.addEventListener('click', (ev) => { ev.preventDefault(); fx.clicks.push('CARD'); }));
    const go = (to: number) => { fx.clicks.push(`page${to + 1}`); idx = to; render(); };
    document.getElementById('next')?.addEventListener('click', () => (idx + 1 < pages.length ? go(idx + 1) : undefined));
    document.getElementById('more')?.addEventListener('click', () => (idx + 1 < pages.length ? go(idx + 1) : undefined));
    document.querySelectorAll<HTMLElement>('.pg').forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.i))));
  };
  render();
  return fx;
}

const fast = { sleep: async () => undefined, pace: async () => undefined, pollMs: 0, polls: 3, scrollStep: () => undefined };

beforeEach(() => { document.body.innerHTML = ''; });

describe('jobIdFromHref', () => {
  it('reads the id from plain and slugged job-view links only', () => {
    expect(jobIdFromHref('https://www.linkedin.com/jobs/view/3912345678/?trk=x')).toBe('3912345678');
    expect(jobIdFromHref('/jobs/view/senior-engineer-at-acme-3912345678?x=1')).toBe('3912345678');
    expect(jobIdFromHref('/jobs/search/?currentJobId=3912345678')).toBeNull();
    expect(jobIdFromHref('/company/acme/')).toBeNull();
  });
});

describe('extractJobCards', () => {
  it('reads title, company, location, posted text and the Easy Apply badge; canonicalises the url', () => {
    mountList([[J(1), J(2, { easy: false, promoted: true, posted: '3 hours ago', slug: true }), J(3, { location: 'Remote' })]]);
    const cards = extractJobCards(document);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toEqual({
      externalId: '3900000001', title: 'Engineer 1', company: 'Company 1', location: 'Berlin, Germany',
      url: 'https://www.linkedin.com/jobs/view/3900000001/', isEasyApply: true, postedText: '2 days ago',
    });
    expect(cards[1]).toMatchObject({ externalId: '3900000002', title: 'Engineer 2', company: 'Company 2', isEasyApply: false, postedText: '3 hours ago' });
    expect(cards[2].location).toBe('Remote');
  });
  it('does not mix up cards, and de-duplicates a job linked twice', () => {
    mountList([[J(1), J(2)]]);
    document.querySelector('.results')!.insertAdjacentHTML('beforeend', '<li><a href="/jobs/view/3900000001/">Engineer 1</a></li>');
    expect(extractJobCards(document).map((c) => c.externalId)).toEqual(['3900000001', '3900000002']);
  });
  it('ignores job links with no company line and non-job links', () => {
    document.body.innerHTML = '<ul><li><a href="/jobs/view/3900000009/">See job</a></li><li><a href="/company/acme/">Acme</a></li></ul>';
    expect(extractJobCards(document)).toEqual([]);
  });
});

describe('extractJobCards on the page chrome (regression: company read as "0 notifications")', () => {
  const chrome = '<a href="#main">Skip to main content</a><nav><a href="/feed/">Home</a><a href="/jobs/">Jobs</a><a href="/notifications/">0 notifications</a></nav>';
  it('a lone job link in a page of chrome never takes the nav text as company or location', () => {
    document.body.innerHTML = `${chrome}<main><div><a href="/jobs/view/3900000050/" aria-label="Backend Engineer">Backend Engineer</a></div></main>`;
    expect(extractJobCards(document)).toEqual([]);
  });
  it('real company and location are read even when the card sits among chrome', () => {
    document.body.innerHTML = `${chrome}<main><ul><li data-occludable-job-id="3900000051"><div class="job-card-container">
      <a class="job-card-list__title" href="/jobs/search-results/?currentJobId=3900000051">Backend Engineer</a>
      <div class="artdeco-entity-lockup__subtitle"><span>Acme Corp</span></div>
      <ul class="job-card-container__metadata-wrapper"><li>Mumbai, Maharashtra, India (Hybrid)</li></ul>
      <span>Easy Apply</span></div></li></ul></main>`;
    const cards = extractJobCards(document);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ externalId: '3900000051', title: 'Backend Engineer', company: 'Acme Corp', location: 'Mumbai, Maharashtra, India (Hybrid)', isEasyApply: true });
  });
  it('reads every card of a list whose links use currentJobId, not only the first', () => {
    const li = (n: number) => `<li data-occludable-job-id="39000000${n}"><div class="job-card-container"><a class="job-card-list__title" href="/jobs/search-results/?currentJobId=39000000${n}">Role ${n}</a><div class="artdeco-entity-lockup__subtitle">Co ${n}</div></div></li>`;
    document.body.innerHTML = `${chrome}<main><ul>${[10, 11, 12, 13].map(li).join('')}</ul></main>`;
    expect(extractJobCards(document).map((c) => c.company)).toEqual(['Co 10', 'Co 11', 'Co 12', 'Co 13']);
  });
  it('a card that has grown into the whole page is not used for text', () => {
    document.body.innerHTML = `${chrome}<main>${'<p>filler text for the page body. </p>'.repeat(80)}<a href="/jobs/view/3900000060/">Data Engineer</a></main>`;
    expect(extractJobCards(document)).toEqual([]);
  });
});

describe('detectScanBlocker', () => {
  it('detects captcha, sign-in wall and unusual-activity notices', () => {
    document.body.innerHTML = `${filler}<iframe src="https://example.com/captcha/challenge"></iframe>`;
    expect(detectScanBlocker(document)).toBe('captcha');
    document.body.innerHTML = `${filler}<form><input type="password" /></form>`;
    expect(detectScanBlocker(document)).toBe('login_wall');
    document.body.innerHTML = `${filler}<h2>Sign in to view more jobs</h2>`;
    expect(detectScanBlocker(document)).toBe('login_wall');
    document.body.innerHTML = `${filler}<p>We noticed unusual activity from your account.</p>`;
    expect(detectScanBlocker(document)).toBe('unusual_activity');
  });
  it('is quiet on a normal list', () => {
    mountList([[J(1)]]);
    expect(detectScanBlocker(document)).toBeNull();
  });
});

describe('findNextControl', () => {
  it('finds Next, the page number after the current one, or See more jobs', () => {
    mountList([[J(1)], [J(2)]], { nav: 'next' });
    expect(findNextControl(document)?.id).toBe('next');
    mountList([[J(1)], [J(2)]], { nav: 'numbers' });
    expect(findNextControl(document)?.textContent).toBe('2');
    mountList([[J(1)], [J(2)]], { nav: 'more' });
    expect(findNextControl(document)?.id).toBe('more');
    mountList([[J(1)]], { nav: 'none' });
    expect(findNextControl(document)).toBeNull();
  });
  it('never offers a card control, Easy Apply, or a link that leaves the job search', () => {
    document.body.innerHTML = `${filler}<button>Easy Apply</button><a href="https://evil.example/">Next</a><a href="/in/someone">Next</a>`;
    expect(findNextControl(document)).toBeNull();
  });
});

describe('scanSearchPages', () => {
  it('reads every page up to maxPages and only clicks pagination', async () => {
    const fx = mountList([[J(1), J(2)], [J(3), J(4)], [J(5), J(6)], [J(7)]]);
    const r = await scanSearchPages(document, { ...fast, maxPages: 3 });
    expect(r.status).toBe('ok');
    expect(r.cards.map((c) => c.externalId)).toEqual(['3900000001', '3900000002', '3900000003', '3900000004', '3900000005', '3900000006']);
    expect(r.pages).toBe(3);
    expect(fx.clicks).toEqual(['page2', 'page3']);
  });
  it('stops when there is no next page, and with numbered pagination', async () => {
    mountList([[J(1)]], { nav: 'none' });
    expect((await scanSearchPages(document, { ...fast, maxPages: 3 })).pages).toBe(1);
    const fx = mountList([[J(1)], [J(2)]], { nav: 'numbers' });
    const r = await scanSearchPages(document, { ...fast, maxPages: 3 });
    expect(r.cards).toHaveLength(2);
    expect(fx.clicks).toEqual(['page2']);
  });
  it('scrolls a few times per page with a pause each time', async () => {
    mountList([[J(1)]], { nav: 'none' });
    let scrolls = 0;
    let paces = 0;
    await scanSearchPages(document, { ...fast, maxPages: 1, maxScrolls: 3, scrollStep: () => { scrolls++; }, pace: async () => { paces++; } });
    expect(scrolls).toBe(3);
    expect(paces).toBeGreaterThanOrEqual(3);
  });
  it('keeps scrolling while the list has empty placeholder cards, and reads them once they fill in', async () => {
    const li = (n: number, filled: boolean) => `<li data-occludable-job-id="39000001${n}">${filled ? `<div class="job-card-container"><a href="/jobs/view/39000001${n}/" aria-label="Role ${n}">Role ${n}</a><div class="artdeco-entity-lockup__subtitle">Co ${n}</div></div>` : ''}</li>`;
    const total = 12;
    let filled = 2;
    const render = () => { document.body.innerHTML = `<main>${filler}<ul>${Array.from({ length: total }, (_, i) => li(10 + i, i < filled)).join('')}</ul></main>`; };
    render();
    let scrolls = 0;
    const r = await scanSearchPages(document, { ...fast, maxPages: 1, scrollStep: () => { scrolls++; filled = Math.min(total, filled + 3); render(); } });
    expect(r.cards).toHaveLength(12);
    expect(scrolls).toBeLessThanOrEqual(8); // stops soon after everything is filled
  });
  it('a card whose link text is a badge or a time still gets its real title (regression: title "43 minutes ago")', () => {
    document.body.innerHTML = `<main><ul><li data-occludable-job-id="3900000201"><div>
      <a href="/jobs/view/3900000201/"><strong>43 minutes ago</strong></a>
      <div class="artdeco-entity-lockup__subtitle">Acme</div>
      <p>SAP Junior Full Stack Developer</p><p>Pune, Maharashtra, India</p></div></li>
      <li data-occludable-job-id="3900000202"><div><a href="/jobs/view/3900000202/" aria-label="Full Stack Developer">Actively reviewing applicants</a>
      <div class="artdeco-entity-lockup__subtitle">Beta</div><p>Mumbai</p></div></li></ul></main>`;
    const cards = extractJobCards(document);
    expect(cards.map((c) => [c.title, c.company, c.location])).toEqual([
      ['SAP Junior Full Stack Developer', 'Acme', 'Pune, Maharashtra, India'],
      ['Full Stack Developer', 'Beta', 'Mumbai'],
    ]);
  });
  it('keeps cards that lazy-load while scrolling', async () => {
    mountList([[J(1)]], { nav: 'none' });
    const r = await scanSearchPages(document, { ...fast, maxPages: 1, scrollStep: () => document.querySelector('.results')!.insertAdjacentHTML('beforeend', cardHtml(J(2))) });
    expect(r.cards.map((c) => c.externalId)).toEqual(['3900000001', '3900000002']);
  });
  it('stops on a captcha before reading anything', async () => {
    document.body.innerHTML = `${header}${filler}<iframe src="https://example.com/captcha/challenge"></iframe>`;
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'blocked', reason: 'captcha', cards: [], pages: 0 });
  });
  it('stops on a sign-in wall and on unusual activity', async () => {
    document.body.innerHTML = `${header}${filler}<form><input type="password" name="session_password" /></form>`;
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'blocked', reason: 'login_wall' });
    document.body.innerHTML = `${header}${filler}<p>Unusual activity detected on your account.</p>`;
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'blocked', reason: 'unusual_activity' });
  });
  it('stops mid-scan when a wall appears after page 1, keeping page 1 and clicking no further', async () => {
    const fx = mountList([[J(1)], [J(2)]]);
    document.getElementById('next')!.addEventListener('click', () => {
      queueMicrotask(() => document.body.insertAdjacentHTML('beforeend', '<h2>Quick security check</h2>'));
    });
    const r = await scanSearchPages(document, { ...fast, maxPages: 3 });
    expect(r).toMatchObject({ status: 'blocked', reason: 'captcha' });
    expect(r.cards.map((c) => c.externalId)).toEqual(['3900000001']);
    expect(fx.clicks.filter((c) => c === 'CARD')).toEqual([]);
  });
  it('a page with content but no recognisable cards pauses the scanner', async () => {
    document.body.innerHTML = `${header}<main>${filler}<ul><li>Some brand new layout</li></ul></main>`;
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'blocked', reason: 'no_cards', cards: [], pages: 0 });
  });
  it('a genuine "no results" page is fine, and a blank page just times out', async () => {
    document.body.innerHTML = `${header}<main>${filler}<h2>No matching jobs found</h2></main>`;
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'ok', cards: [], pages: 0, empty: true });
    document.body.innerHTML = '<div>Loading</div>';
    expect(await scanSearchPages(document, { ...fast, maxPages: 3 })).toMatchObject({ status: 'timeout' });
  });
  it('never clicks a job card, Easy Apply or dismiss control', async () => {
    const fx = mountList([[J(1), J(2)], [J(3)]]);
    await scanSearchPages(document, { ...fast, maxPages: 2 });
    expect(fx.clicks).not.toContain('CARD');
  });
});

describe('relaxed fallback (filtered search empty -> broader search)', () => {
  const search = { url: 'https://www.linkedin.com/jobs/search/?keywords=SDE&f_E=2', relaxedUrl: 'https://www.linkedin.com/jobs/search/?keywords=SDE' };

  it('a no-results page leads to ONE retry on the relaxed URL, whose cards belong to the same search', async () => {
    document.body.innerHTML = `${header}<main>${filler}<h2>No matching jobs found</h2></main>`;
    const first = await scanSearchPages(document, { ...fast, maxPages: 2 });
    expect(first).toMatchObject({ status: 'ok', empty: true, cards: [] });
    expect(shouldRetryRelaxed(search, first, false)).toBe(true);
    // the worker navigates the tab to relaxedUrl; the reader runs again on that page
    mountList([[J(1), J(2)]]);
    const second = await scanSearchPages(document, { ...fast, maxPages: 2 });
    expect(second.cards.map((c) => c.externalId)).toEqual([J(1).id, J(2).id]);
    expect(shouldRetryRelaxed(search, second, true)).toBe(false);
  });
  it('a relaxed page that is empty too is not retried again', async () => {
    document.body.innerHTML = `${header}<main>${filler}<h2>No matching jobs found</h2></main>`;
    const r = await scanSearchPages(document, { ...fast, maxPages: 2 });
    expect(shouldRetryRelaxed(search, r, true)).toBe(false);
  });
  it('never retries after a captcha / sign-in wall, a stall, or when there were cards', async () => {
    const wall = { status: 'blocked' as const, reason: 'login_wall' as const, cards: [], pages: 0 };
    for (const reason of ['login_wall', 'captcha', 'unusual_activity'] as const) expect(shouldRetryRelaxed(search, { ...wall, reason }, false)).toBe(false);
    expect(shouldRetryRelaxed(search, { status: 'timeout', cards: [], pages: 0 }, false)).toBe(false);
    document.body.innerHTML = `${header}<main>${filler}<input name="session_key"></main>`;
    const blocked = await scanSearchPages(document, { ...fast, maxPages: 2 });
    expect(blocked.status).toBe('blocked');
    expect(shouldRetryRelaxed(search, blocked, false)).toBe(false);
    mountList([[J(1)]]);
    expect(shouldRetryRelaxed(search, await scanSearchPages(document, { ...fast, maxPages: 1 }), false)).toBe(false);
  });
  it('an unrecognisable list (content but no cards) is retried once as well', () => {
    expect(shouldRetryRelaxed(search, { status: 'blocked', reason: 'no_cards', cards: [], pages: 0 }, false)).toBe(true);
  });
  it('needs a relaxed URL that differs from the search URL', () => {
    const ok = { status: 'ok' as const, cards: [], pages: 0 };
    expect(shouldRetryRelaxed({ url: search.url }, ok, false)).toBe(false);
    expect(shouldRetryRelaxed({ url: search.url, relaxedUrl: search.url }, ok, false)).toBe(false);
  });
});

const posting = (n: number, o: any = {}) => ({
  jobPostingTitle: `Backend Engineer ${n}`,
  jobPostingUrn: `urn:li:fsd_jobPosting:${3800000000 + n}`,
  primaryDescription: { text: `Fakeco ${n}` },
  secondaryDescription: { text: 'Testville (Hybrid)' },
  footerItems: [{ type: 'EASY_APPLY_TEXT', text: { text: 'Easy Apply' } }],
  ...o,
});
const mountEmbedded = (...payloads: unknown[]) => {
  document.body.innerHTML = payloads.map((p, i) => `<code id="bpr-guid-${i}" style="display:none">${typeof p === 'string' ? p : JSON.stringify(p)}</code>`).join('');
};

describe('extractEmbeddedJobs', () => {
  it('reads postings nested in embedded JSON: title, company, location, Easy Apply, canonical url', () => {
    mountEmbedded({ data: { included: [{ x: [posting(1)] }, posting(2, { footerItems: [{ type: 'LISTED_DATE', text: { text: '3 days ago' } }] })] } });
    const cards = extractEmbeddedJobs(document);
    expect(cards).toEqual([
      { externalId: '3800000001', title: 'Backend Engineer 1', company: 'Fakeco 1', location: 'Testville (Hybrid)', url: 'https://www.linkedin.com/jobs/view/3800000001/', isEasyApply: true, postedText: '' },
      expect.objectContaining({ externalId: '3800000002', isEasyApply: false }),
    ]);
  });
  it('accepts title + jobPostingUrn, companyName / formattedLocation, and other id fields', () => {
    mountEmbedded([
      { title: 'Data Engineer', jobPostingUrn: 'urn:li:fsd_jobPosting:3800000010', companyName: 'Fakeco X', formattedLocation: 'Nowhere' },
      { jobPostingTitle: 'ML Engineer', entityUrn: 'urn:li:fsd_jobPostingCard:(3800000011,JOBS_SEARCH)', primaryDescription: { text: 'Fakeco Y' } },
      { jobPostingTitle: 'SRE', '*jobPosting': 'urn:li:fsd_jobPosting:3800000012' },
      { title: 'No urn so not a job' },
    ]);
    const cards = extractEmbeddedJobs(document);
    expect(cards.map((c) => c.externalId)).toEqual(['3800000010', '3800000011', '3800000012']);
    expect(cards[0]).toMatchObject({ company: 'Fakeco X', location: 'Nowhere' });
    expect(cards[1].company).toBe('Fakeco Y');
  });
  it('treats "easy apply" text in a footer item as Easy Apply, and the Easy Apply filter flag applies to embedded cards', () => {
    mountEmbedded(posting(3, { footerItems: [{ text: { text: 'Easy apply' } }] }), posting(4, { footerItems: [] }));
    expect(extractEmbeddedJobs(document).map((c) => c.isEasyApply)).toEqual([true, false]);
    expect(extractEmbeddedJobs(document, true).map((c) => c.isEasyApply)).toEqual([true, true]);
  });
  it('skips bad JSON, non-JSON text, oversized text, page chrome and ids that are not job ids', () => {
    mountEmbedded('{ not json', 'hello', '[' + ' '.repeat(2 * 1024 * 1024 + 1) + ']', posting(5, { primaryDescription: { text: '3 notifications' } }), posting(6, { jobPostingUrn: 'urn:li:fsd_company:123456789' }), posting(7, { jobPostingTitle: 'Jobs' }), posting(8));
    expect(extractEmbeddedJobs(document).map((c) => c.externalId)).toEqual(['3800000008']);
  });
  it('stops at depth 12', () => {
    let deep: any = posting(9);
    for (let i = 0; i < 14; i++) deep = { n: deep };
    mountEmbedded(deep, { a: { b: posting(1) } });
    expect(extractEmbeddedJobs(document).map((c) => c.externalId)).toEqual(['3800000001']);
  });
});

describe('mergeCards', () => {
  const c = (id: string, o: Partial<ReturnType<typeof J> & { company: string; location: string }> = {}) => ({ externalId: id, title: 'T', company: 'DomCo', location: '', url: `https://www.linkedin.com/jobs/view/${id}/`, isEasyApply: false, postedText: '1 day ago', ...o });
  it('a DOM card wins, but empty company/location come from the embedded card; embedded-only cards are added', () => {
    const merged = mergeCards([c('1', { location: '' }), c('2', { company: 'Keep', location: 'Here' })], [c('1', { company: 'EmbCo', location: 'Emb Place', isEasyApply: true }), c('2', { company: 'Other', location: 'Else' }), c('3', { company: 'OnlyEmb' })]);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({ company: 'DomCo', location: 'Emb Place', isEasyApply: false, postedText: '1 day ago' });
    expect(merged[1]).toMatchObject({ company: 'Keep', location: 'Here' });
    expect(merged[2].company).toBe('OnlyEmb');
  });
});

describe('scanSearchPages with embedded data and diag', () => {
  it('reads embedded cards when the list has not rendered, marks them Easy Apply under the filter, and reports diag', async () => {
    document.body.innerHTML = `${header}${filler}<ul><li data-occludable-job-id="3800000001"></li><li data-occludable-job-id="3800000002"></li></ul><code>${JSON.stringify([posting(1), posting(2, { footerItems: [] })])}</code>`;
    const r = await scanSearchPages(document, { ...fast, maxPages: 1, maxScrolls: 2, easyApplyFilter: true, scrollStep: () => undefined });
    expect(r.status).toBe('ok');
    expect(r.cards.map((c) => [c.externalId, c.isEasyApply])).toEqual([['3800000001', true], ['3800000002', true]]);
    expect(r.diag).toMatchObject({ visibility: expect.any(String), domCards: 0, embeddedCards: 2, placeholders: 2, occludableIds: 2, scrolls: 2, path: expect.any(String) });
  });
  it('does not mark DOM cards Easy Apply from the filter flag', async () => {
    mountList([[J(1, { easy: false })]], { nav: 'none' });
    const r = await scanSearchPages(document, { ...fast, maxPages: 1, maxScrolls: 1, easyApplyFilter: true });
    expect(r.cards[0].isEasyApply).toBe(false);
    expect(r.diag?.domCards).toBe(1);
  });
});
