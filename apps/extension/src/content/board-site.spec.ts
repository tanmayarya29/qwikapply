import { describe, expect, it, vi } from 'vitest';
import type { SiteFacts } from '../shared/sites';
import { boardFits, boardSignedIn, boardWall, boardWorthOpening, readBoardCards, readBoardJob, readBoardProfile, workBoardSite, type BoardDeps } from './board-site';

const facts = (o: Partial<SiteFacts> = {}): SiteFacts => ({
  sites: [{ site: 'naukri', available: true, enabled: true, allowed: true, reason: '', nextAllowedAt: null, startedToday: 0, dailyLimit: 1000, signedIn: true, checkedAt: null }],
  profile: { skills: ['nodejs', 'postgresql', 'aws'], roles: ['Backend Engineer'], years: 4 },
  rules: { excludeKeywords: ['sales'], includeKeywords: [], maxYearsRequired: 4, graduationYears: [] },
  ...o,
});

const GOOD = 'We need a backend engineer who builds services with Node.js, PostgreSQL and AWS every day.';
const NAUKRI = 'https://www.naukri.com/job-listings-backend-123';
const FOUNDIT = 'https://www.foundit.in/job/backend-engineer-acme-123';
/** Made-up jobs, built like the real pages. */
const naukriJob = (o: { years?: string; applied?: boolean } = {}) => `<h1>Backend Engineer</h1>
  <div class="styles_jd-header-comp-name__x"><a></a><a>Acme</a><a>4.512 Reviews</a></div>
  <div class="styles_jhc__exp__x">${o.years ?? '3 - 5 years'}</div><span class="styles_jhc__location__x">Pune</span>
  ${o.applied ? '<span id="already-applied">Applied</span>' : '<button id="apply-button">Apply</button>'}
  <section class="styles_job-desc-container__x">${GOOD}</section>`;
const foundit = (word: string) => `<h1 id="jdPageTitle">Backend Engineer</h1><a id="jgPageCompany">Acme</a><div id="jdPageJobExperience">3-5 Years</div><div id="jdPageJobLocation">Pune</div>
  <div id="applyJobJD"><button>${word}</button></div><section id="jobDescription">${GOOD}</section><div class="similar"><button id="applyBtn">Quick Apply</button></div>`;

const deps = (o: Partial<BoardDeps> = {}) => {
  const d = {
    site: 'naukri', facts: facts(), seen: [], sleep: async () => undefined, saw: vi.fn(async () => undefined), go: vi.fn(async () => undefined), giveUp: vi.fn(async () => undefined),
    start: vi.fn(async () => 'a1'), allowed: vi.fn(async () => true), submit: vi.fn(async () => undefined), report: vi.fn(async () => undefined), answers: vi.fn(async () => []), say: () => undefined, ...o,
  };
  return d as typeof d & BoardDeps;
};

/** The chat Naukri opens after Apply: one question at a time, and the application goes out after the last. */
function chat(questions: string[]) {
  const said: string[] = [];
  const box = document.createElement('div');
  box.className = 'chatbot_DrawerContentWrapper';
  const ask = () => {
    const q = questions[said.length];
    if (!q) {
      box.remove();
      document.getElementById('apply-button')!.outerHTML = '<span id="already-applied">Applied</span>';
      return;
    }
    const [text, ...options] = q.split('|');
    box.insertAdjacentHTML('beforeend', `<div class="botMsg">${text}</div>`);
    box.querySelector('.foot')?.remove();
    box.insertAdjacentHTML('beforeend', `<div class="foot">${options.length ? options.map((o) => `<input type="radio" name="r" id="${o}" value="${o}"><label for="${o}">${o}</label>`).join('') : '<div class="textArea" contenteditable="true"></div>'}<div class="sendMsg">Save</div></div>`);
    box.querySelector<HTMLElement>('.sendMsg')!.onclick = () => {
      said.push(box.querySelector<HTMLInputElement>('input:checked')?.value ?? box.querySelector('.textArea')?.textContent ?? '');
      ask();
    };
  };
  document.getElementById('apply-button')!.onclick = () => {
    document.body.append(box);
    ask();
  };
  return said;
}

describe('applying on Naukri', () => {
  const known = (values: Record<string, string>) => vi.fn(async (f: { key: string; label: string }[]) => f.map(({ key, label }) => ({ key, value: values[label] ?? null, source: 'saved' }))) as never;

  it('answers each question of the chat, and claims the attempt before it presses Apply', async () => {
    document.body.innerHTML = naukriJob();
    const said = chat(['Years with Node.js?', 'Ready to move to Pune?|Yes|No']);
    const d = deps({ answers: known({ 'Years with Node.js?': '4', 'Ready to move to Pune?': 'yes' }) });
    expect(await workBoardSite(document, NAUKRI, d)).toBe('done');
    expect(said).toEqual(['4', 'Yes']);
    expect(d.submit.mock.invocationCallOrder[0]).toBeLessThan(d.report.mock.invocationCallOrder[0]);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
    expect(d.start).toHaveBeenCalledWith({ url: NAUKRI, title: 'Backend Engineer', company: 'Acme', location: 'Pune' });
  });
  it('waits for the first question while the chat only says hello, and keeps the resume on the profile', async () => {
    document.body.innerHTML = naukriJob();
    const hello = 'Hi Asha, thank you for showing interest. Kindly answer all the recruiter\'s questions to successfully apply for the job.';
    const said = chat([hello, 'Please upload your resume.|Upload Resume|I will do it later', 'Years with Node.js?']);
    let naps = 0;
    const answers = known({ [hello]: 'Never to be sent', 'Years with Node.js?': '4' });
    // The site moves on from its greeting by itself.
    const d = deps({ answers, sleep: async () => void (++naps === 6 && document.querySelector<HTMLElement>('.sendMsg')!.click()) });
    expect(await workBoardSite(document, NAUKRI, d)).toBe('done');
    expect(said).toEqual(['', 'I will do it later', '4']);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });
  it('hands over a question it has no answer to, or whose answer is not among the choices', async () => {
    for (const value of [undefined, 'Maybe']) {
      document.body.innerHTML = naukriJob();
      const said = chat(['Ready to move to Pune?|Yes|No']);
      const d = deps(value ? { answers: known({ 'Ready to move to Pune?': value }) } : {});
      expect(await workBoardSite(document, NAUKRI, d)).toBe('done');
      expect(said).toEqual([]);
      expect(d.report).toHaveBeenCalledTimes(1);
      expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'stopped', reason: 'question_unanswered', questions: [expect.objectContaining({ label: 'Ready to move to Pune?', options: ['Yes', 'No'] })] });
    }
  });
  it('opens the job’s page afresh when nothing tells, and never takes the description’s words for it', async () => {
    document.body.innerHTML = naukriJob().replace(GOOD, `${GOOD} You have successfully applied Node.js before.`);
    const d = deps();
    expect(await workBoardSite(document, NAUKRI, d)).toBe('moving');
    expect(d.go).toHaveBeenCalledWith(NAUKRI);
    expect(d.report).not.toHaveBeenCalled();
  });
  it('looks at the other lists, then at jobs begun earlier', async () => {
    const start = 'https://www.naukri.com/mnjuser/recommendedjobs';
    document.body.innerHTML = '<div class="tab-list-item">Applies</div><div class="tab-list-item">Profile</div><div id="l"><article><a href="/job-listings-shop-1">Store Manager</a></article></div>';
    document.querySelectorAll<HTMLElement>('.tab-list-item')[1].onclick = () => (document.getElementById('l')!.innerHTML = '<article><a href="/job-listings-backend-2">Backend Engineer</a></article>');
    const d = deps();
    expect(await workBoardSite(document, start, d)).toBe('moving');
    expect(d.go).toHaveBeenCalledWith('https://www.naukri.com/job-listings-backend-2');
    const again = deps({ seen: ['https://www.naukri.com/job-listings-backend-2'], retry: [{ applicationId: 'r1', url: NAUKRI }] });
    await workBoardSite(document, start, again);
    expect(again.go).toHaveBeenCalledWith(NAUKRI);
  });
});

describe('an earlier application', () => {
  const check = { applicationId: 'old', url: NAUKRI };
  it.each([
    ['went out', naukriJob({ applied: true }), { outcome: 'submitted' }],
    ['did not go out', naukriJob(), { outcome: 'stopped', reason: 'not_sent' }],
  ])('%s, as the job’s own page says', async (_what, html, result) => {
    document.body.innerHTML = html;
    const d = deps({ check });
    expect(await workBoardSite(document, NAUKRI, d)).toBe('moving');
    expect(d.report.mock.calls).toEqual([['old', result]]);
    expect(d.start).not.toHaveBeenCalled();
  });
  it('is left alone when the job was taken down', async () => {
    document.body.innerHTML = '<h1>Job expired</h1>';
    const d = deps({ check });
    await workBoardSite(document, NAUKRI, d);
    expect(d.report).not.toHaveBeenCalled();
    expect(d.giveUp).toHaveBeenCalledWith(NAUKRI);
  });
  it('is confirmed by the page that follows it', async () => {
    document.body.innerHTML = '<p>You have successfully applied to Backend Engineer</p>';
    const d = deps({ check: { ...check, latest: true } });
    expect(await workBoardSite(document, 'https://www.naukri.com/myapply/saveApply', d)).toBe('done');
    expect(d.report).toHaveBeenCalledWith('old', { outcome: 'submitted' });
  });
});

describe('board-site helpers (Naukri & Foundit)', () => {
  it('detects signed-in state from paths and links', () => {
    document.body.innerHTML = '<a href="/mnjuser/profile">Profile</a>';
    expect(boardSignedIn('naukri', document, '/mnjuser/recommendedjobs')).toBe(true);
    expect(boardSignedIn('naukri', document, '/nlogin/login')).toBe(false);
    document.body.innerHTML = '<a href="/seeker/dashboard">Dashboard</a>';
    expect(boardSignedIn('foundit', document, '/seeker/dashboard')).toBe(true);
    expect(boardSignedIn('foundit', document, '/rio/login')).toBe(false);
  });

  it('reads Naukri and Foundit job cards and ignores off-site links', () => {
    document.body.innerHTML = `
      <article class="srp-jobtuple-wrapper">
        <a href="https://www.naukri.com/job-listings-backend-engineer-acme-123?src=x">Backend Engineer</a>
        <span class="comp-name">Acme</span><span class="locWdth">Bengaluru</span>
      </article>
      <article class="srp-jobtuple-wrapper">
        <a href="https://evil.example/job-listings-x">Bad</a>
      </article>`;
    const cards = readBoardCards('naukri', document, 'https://www.naukri.com/mnjuser/recommendedjobs');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ url: 'https://www.naukri.com/job-listings-backend-engineer-acme-123', title: 'Backend Engineer', company: 'Acme', applied: false });
    expect(boardWorthOpening(cards[0], facts(), new Set())).toBe(true);
    expect(boardWorthOpening(cards[0], facts(), new Set([cards[0].url]))).toBe(false);
  });

  it('reads a Naukri job with its company’s plain name and its years', () => {
    document.body.innerHTML = naukriJob();
    const job = readBoardJob('naukri', document, NAUKRI);
    expect(job).toMatchObject({ title: 'Backend Engineer', company: 'Acme', location: 'Pune' });
    expect(job?.apply).not.toBeNull();
    expect(boardFits(job!, facts())).toBe(true);
    document.body.innerHTML = naukriJob({ years: '9 - 12 years' });
    expect(boardFits(readBoardJob('naukri', document, NAUKRI)!, facts())).toBe(false);
  });

  it('presses neither Apply on a company’s own site nor that of another job on the page', () => {
    document.body.innerHTML = foundit('Apply Now');
    expect(readBoardJob('foundit', document, FOUNDIT)).toMatchObject({ company: 'Acme', apply: null });
    document.body.innerHTML = foundit('Quick Apply');
    expect(readBoardJob('foundit', document, FOUNDIT)?.apply?.closest('#applyJobJD')).toBeTruthy();
    document.body.innerHTML = '<div class="job-card__card"><div class="job-card__main"><a href="/job/backend-engineer-acme-12">Backend Engineer</a><a href="/search/acme-1-jobs-career">Acme</a></div><button>Save</button><button>Apply Now</button></div>';
    expect(readBoardCards('foundit', document, 'https://www.foundit.in/seeker/dashboard')[0]).toMatchObject({ company: 'Acme', elsewhere: true });
  });

  it('reads profile text without pay details', () => {
    document.body.innerHTML = '<main>Backend Engineer building TypeScript and Node services for three years.\nExpected CTC: 20 LPA\nEdit\n<div class="skills"><span>TypeScript</span><span>Node</span></div></main>';
    const p = readBoardProfile(document);
    expect(p?.text).not.toMatch(/CTC|LPA|Edit/);
    expect(p?.skills).toEqual(['TypeScript', 'Node']);
  });

  it('stops on warning banner', () => {
    document.body.innerHTML = '<h1>Access Denied - unusual activity detected</h1>';
    expect(boardWall(document)).toBe('warning');
  });

  it('does not treat "Applied Scientist" in card text as already applied', () => {
    document.body.innerHTML = `
      <article class="srp-jobtuple">
        <a href="https://www.naukri.com/job-listings-applied-scientist-999">Applied Scientist</a>
        <div class="comp-name">Acme AI</div>
        <span class="tag">Applied ML</span>
      </article>`;
    expect(readBoardCards('naukri', document, 'https://www.naukri.com/')[0]?.applied).toBe(false);
  });
});
