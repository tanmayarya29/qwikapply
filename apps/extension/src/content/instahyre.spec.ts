import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteFacts } from '../shared/sites';
import { findApplyButton, fits, modalShowsApplied, readCards, readOpenJob, readOwnProfile, signedIn, siteWall, worthOpening, type OpenJob } from './instahyre';
import { looseExperienceMatches, looseTitleMatches, workInstahyre, type Deps } from './instahyre-flow';

/** A made-up page that behaves like the real one: lists that change, a window with the job, and what Apply leads to. */
interface Job { company: string; title: string; years?: string; text?: string; elsewhere?: boolean }
const GOOD = 'We need a backend engineer who builds services with Node.js, PostgreSQL and AWS every day.';
const facts: SiteFacts = {
  sites: [],
  profile: { skills: ['nodejs', 'postgresql', 'aws'], roles: ['Backend Engineer'], years: 4 },
  rules: { excludeKeywords: ['sales'], includeKeywords: [], maxYearsRequired: 5, graduationYears: [] },
};
const keyOf = (j: Job) => `${j.company} - ${j.title}`;

function site(o: { applied?: Job[]; recommended?: Job[]; searches?: Record<string, Job[]>; questions?: string; silent?: boolean; wallAfter?: string }) {
  const applied = [...(o.applied ?? [])];
  const sent: string[] = [];
  document.title = 'Opportunities';
  document.body.innerHTML = `<a href="/candidate/inbox/">Inbox</a><div class="tab">Recommended jobs 1</div><div class="tab">Applied jobs 1</div><div id="list"></div><div id="window"></div>
    ${Object.keys(o.searches ?? {}).map((n) => `<div class="search-info"><b>${n}</b><div class="search-btn"><a>Search</a></div></div>`).join('')}`;
  const list = document.getElementById('list')!;
  const win = document.getElementById('window')!;
  const send = (j: Job) => {
    sent.push(keyOf(j));
    if (!o.silent) applied.unshift(j);
    win.innerHTML = '';
  };
  const open = (j: Job) => {
    win.innerHTML = `<div class="application-modal-wrap"><div class="application-modal-close">x</div><div class="profile-info"><h1>${j.title}</h1><h2 class="company-name">${j.company}</h2>
      <div class="job-locations"><span class="location-span">Pune</span><span class="experience">${j.years ?? '3-5 Years'}</span></div></div><div id="job-description">${j.text ?? GOOD}</div>
      <div class="bar-actions"><div class="apply"><button>${j.elsewhere ? 'Apply on company site' : 'Apply'}</button></div></div></div>`;
    win.querySelector<HTMLElement>('.application-modal-close')!.onclick = () => (win.innerHTML = '');
    win.querySelector<HTMLElement>('.apply button')!.onclick = () => {
      if (o.wallAfter) win.innerHTML = `<h2>${o.wallAfter}</h2>`;
      else if (!o.questions) send(j);
      else {
        win.innerHTML = `<div class="instascreen-apply-modal"><div class="app-modal">${o.questions}<button>Submit</button></div></div>`;
        win.querySelector('button')!.onclick = () => send(j);
      }
    };
  };
  const show = (jobs: Job[], done = false) => {
    list.innerHTML = jobs.map((j) => `<a id="employer-profile-opportunity"><h2 class="company-name">${keyOf(j)}</h2><div class="action-links">${done ? 'Applied today' : '<button>View job »</button>'}</div></a>`).join('');
    list.querySelectorAll('button').forEach((b, i) => (b.onclick = () => open(jobs[i])));
  };
  const [recommendedTab, appliedTab] = Array.from(document.querySelectorAll<HTMLElement>('.tab'));
  recommendedTab.onclick = () => show(o.recommended ?? []);
  appliedTab.onclick = () => show(applied, true);
  document.querySelectorAll<HTMLElement>('.search-info').forEach((s) => (s.querySelector('a')!.onclick = () => show(o.searches![s.querySelector('b')!.textContent!])));
  show(applied, true);
  return { sent };
}

const deps = (o: Partial<Deps> = {}) => {
  const d = {
    facts, seen: [], sleep: async () => undefined, saw: vi.fn(async () => undefined), jobUrl: vi.fn(async () => 'https://www.instahyre.com/job-1-x/'),
    listed: vi.fn(async () => [] as (string | null)[]), start: vi.fn(async () => 'a1'), allowed: vi.fn(async () => true), submit: vi.fn(async () => undefined), report: vi.fn(async () => undefined),
    answers: vi.fn(async () => []), say: () => undefined, ...o,
  };
  return d as typeof d & Deps;
};
const acme: Job = { company: 'Acme', title: 'Backend Engineer' };
const beta: Job = { company: 'Beta', title: 'Backend Engineer' };

beforeEach(() => (document.body.innerHTML = ''));

describe('applying', () => {
  it('uses loose title and max-years experience matching, skipping unrelated roles and over-senior posts', async () => {
    expect(looseTitleMatches('Platform Engineer', facts)).toBe(true);
    expect(looseTitleMatches('Backend Developer', facts)).toBe(true);
    expect(looseTitleMatches('Store Manager', facts)).toBe(false);
    expect(looseExperienceMatches('Backend Engineer', 'Experience: 3-5 Years of experience.', facts)).toBe(true);
    expect(looseExperienceMatches('Backend Engineer', 'Experience: 9-12 Years of experience.', facts)).toBe(false);

    const { sent } = site({ applied: [beta], recommended: [{ company: 'Shop', title: 'Store Manager' }, { company: 'Old', title: 'Backend Engineer', years: '9-12 Years' }, { company: 'AnyCo', title: 'Platform Engineer', years: '2-4 Years' }] });
    const d = deps();
    expect(await workInstahyre(document, d)).toBe('done');
    expect(sent).toEqual(['AnyCo - Platform Engineer']);
    expect(d.start).toHaveBeenCalledWith({ url: 'https://www.instahyre.com/job-1-x/', title: 'Platform Engineer', company: 'AnyCo', location: 'Pune' });
    expect(d.submit.mock.invocationCallOrder[0]).toBeLessThan(d.report.mock.invocationCallOrder[0]);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });
  it('says so when no confirmation shows, and presses only once', async () => {
    const { sent } = site({ applied: [beta], recommended: [acme], silent: true });
    const d = deps();
    await workInstahyre(document, d);
    expect(sent).toHaveLength(1);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'stopped', reason: 'unconfirmed' });
  });
  it('goes on to each saved search, and leaves out companies already applied to and jobs seen before', async () => {
    const { sent } = site({ applied: [beta], recommended: [beta], searches: { one: [{ company: 'Seen', title: 'Backend Engineer' }], two: [acme] } });
    const d = deps({ seen: ['Seen - Backend Engineer'] });
    expect(await workInstahyre(document, d)).toBe('done');
    expect(sent).toEqual(['Acme - Backend Engineer']);
    expect(d.saw).toHaveBeenCalledTimes(1); // the others were never opened
  });
  it('presses nothing on a job the server refuses, or one that is applied to elsewhere', async () => {
    const { sent } = site({ applied: [beta], recommended: [acme, { company: 'Far', title: 'Backend Engineer', elsewhere: true }] });
    const d = deps({ start: vi.fn(async () => Promise.reject(new Error('one per company'))) });
    expect(await workInstahyre(document, d)).toBe('empty');
    expect(d.start).toHaveBeenCalledTimes(1);
    expect(d.submit).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
  it('ends when the day’s limit is reached meanwhile, without marking the job as seen', async () => {
    site({ applied: [beta], recommended: [acme] });
    const d = deps({ start: vi.fn(async () => Promise.reject(new Error('limit'))), allowed: vi.fn(async () => false) });
    expect(await workInstahyre(document, d)).toBe('done');
    expect(d.saw).not.toHaveBeenCalled();
  });
});

describe('earlier applications', () => {
  const earlier = (n: number, o: object = {}) => ({ site: 'instahyre', applicationId: `old${n}`, url: `https://www.instahyre.com/job-${n}-x/`, title: 'Backend Engineer', company: `C${n}`, pressed: true, ...o });
  it('are settled by the user’s own list there', async () => {
    site({ applied: [beta] });
    const d = deps({ facts: { ...facts, unfinished: [earlier(1), earlier(2)] }, listed: vi.fn(async () => ['https://www.instahyre.com/job-1-x/']) });
    await workInstahyre(document, d);
    expect(d.report.mock.calls).toEqual([['old1', { outcome: 'submitted' }], ['old2', { outcome: 'stopped', reason: 'not_sent' }]]);
  });
  it('stay open when the list was not read to its end', async () => {
    site({ applied: [beta] });
    document.querySelectorAll('.tab')[1].textContent = 'Applied jobs 40';
    const d = deps({ facts: { ...facts, unfinished: [earlier(2)] }, listed: vi.fn(async () => ['https://www.instahyre.com/job-1-x/']) });
    await workInstahyre(document, d);
    expect(d.report).not.toHaveBeenCalled();
  });
  it('may be opened again when nothing went out', async () => {
    const { sent } = site({ applied: [beta], recommended: [acme] });
    const d = deps({ seen: ['Acme - Backend Engineer'], facts: { ...facts, unfinished: [earlier(3, { company: 'Acme', pressed: false })] } });
    await workInstahyre(document, d);
    expect(sent).toEqual(['Acme - Backend Engineer']);
  });
});

describe('questions and walls', () => {
  const question = '<label for="q">Your notice period?</label><input id="q" type="text">';
  it('answers what is known and sends it', async () => {
    const { sent } = site({ applied: [beta], recommended: [acme], questions: question });
    const d = deps({ answers: vi.fn(async (f) => [{ key: f[0].key, value: '30 days', source: 'profile' }]) as never });
    await workInstahyre(document, d);
    expect(sent).toHaveLength(1);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });
  it('hands over a question it cannot answer, even one not marked as required', async () => {
    const { sent } = site({ applied: [beta], recommended: [acme], questions: question });
    const d = deps();
    expect(await workInstahyre(document, d)).toBe('done');
    expect(sent).toEqual([]);
    expect(d.report).toHaveBeenCalledWith('a1', expect.objectContaining({ reason: 'question_unanswered', questions: [expect.objectContaining({ label: 'Your notice period?' })] }));
  });
  it('stops at a warning after Apply', async () => {
    site({ applied: [beta], recommended: [acme], wallAfter: 'Unusual activity on your account' });
    const d = deps();
    expect(await workInstahyre(document, d)).toEqual({ wall: 'warning', reported: true });
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'stopped', reason: 'warning' });
  });
  it('knows a warning from a job that mentions one', () => {
    document.body.innerHTML = '<div class="application-modal-wrap"><h2>You will find unusual traffic</h2></div>';
    expect(siteWall(document)).toBe(null);
    document.body.innerHTML = '<h1>Sorry, you have been blocked</h1>';
    expect(siteWall(document)).toBe('warning');
  });

  it('clicks .btn-primary.new-btn Apply, opens .btn-interested View job, closes extra popups, and uses .pagination li Next', async () => {
    let appliedNow = false;
    let popupClosed = false;
    let appliedTab = false;
    document.title = 'Opportunities';
    document.body.innerHTML = `
      <a href="/candidate/inbox/">Inbox</a>
      <div class="tab">Recommended jobs 1</div>
      <div class="tab">Applied jobs 1</div>
      <div id="list"></div>
      <div id="popup"><button id="popClose">Close</button></div>
      <div id="win"></div>
      <ul class="pagination"><li class="next"><a href="#">Next</a></li></ul>`;
    const list = document.getElementById('list')!;
    const win = document.getElementById('win')!;
    const pop = document.getElementById('popup')!;
    document.getElementById('popClose')!.onclick = () => { popupClosed = true; pop.remove(); };
    const render = () => {
      if (appliedTab) {
        list.innerHTML = appliedNow
          ? `<a id="employer-profile-opportunity"><h2 class="company-name">Nova - Backend Engineer</h2><div class="action-links">Applied today</div></a>`
          : '';
        return;
      }
      list.innerHTML = `<a id="employer-profile-opportunity"><h2 class="company-name">Nova - Backend Engineer</h2><div class="action-links"><button class="btn-interested">View job »</button></div></a>`;
      list.querySelector<HTMLElement>('.btn-interested')!.onclick = () => {
        win.innerHTML = `<div class="application-modal-wrap"><div class="profile-info"><h1>Backend Engineer</h1><h2 class="company-name">Nova</h2></div><div id="job-description">${GOOD}</div><button class="btn-primary new-btn">Apply now</button></div>`;
        win.querySelector<HTMLElement>('.btn-primary.new-btn')!.onclick = () => {
          appliedNow = true;
          win.innerHTML = `<div class="modal show"><button>Close</button></div>`;
          win.querySelector<HTMLElement>('button')!.onclick = () => (win.innerHTML = '');
        };
      };
    };
    const [recTab, appTab] = Array.from(document.querySelectorAll<HTMLElement>('.tab'));
    recTab.onclick = () => { appliedTab = false; render(); };
    appTab.onclick = () => { appliedTab = true; render(); };
    appliedTab = true;
    render();
    const d = deps();
    expect(await workInstahyre(document, d)).toBe('done');
    expect(popupClosed).toBe(true);
    expect(appliedNow).toBe(true);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });

  it('does not click page-level filter chips containing × or unrelated Apply buttons', async () => {
    const { closePopups, readOpenJob } = await import('./instahyre');
    const chipClicked = vi.fn();
    document.body.innerHTML = `<button id="chip">Backend ×</button><div class="application-modal-wrap"><div class="profile-info"><h1>Backend Engineer</h1><h2 class="company-name">Nova</h2></div><div id="job-description">${GOOD}</div><button class="btn-primary new-btn">Apply filter</button></div>`;
    document.getElementById('chip')!.onclick = chipClicked;
    expect(readOpenJob(document)?.apply).toBeNull();
    expect(closePopups(document)).toBe(false);
    expect(chipClicked).not.toHaveBeenCalled();
  });

  it('re-queries the live Apply button after async submit() and recognizes in-modal Applied state', async () => {
    const clickedStale = vi.fn();
    const clickedFresh = vi.fn();
    let appliedTab = false;
    document.title = 'Opportunities';
    document.body.innerHTML = `
      <a href="/candidate/inbox/">Inbox</a>
      <div class="tab">Recommended jobs 1</div>
      <div class="tab">Applied jobs 0</div>
      <div id="list"></div>
      <div id="win"></div>`;
    const list = document.getElementById('list')!;
    const win = document.getElementById('win')!;
    const render = () => {
      if (appliedTab) {
        list.innerHTML = '';
        return;
      }
      list.innerHTML = `<a id="employer-profile-opportunity"><h2 class="company-name">Upswing - Backend Developer</h2><div class="action-links"><button class="btn-interested">View job »</button></div></a>`;
      list.querySelector<HTMLElement>('.btn-interested')!.onclick = () => {
        win.innerHTML = `<div class="application-modal-wrap"><div class="profile-info"><h1>Backend Developer</h1><h2 class="company-name">Upswing</h2></div><div id="job-description">${GOOD}</div><button class="btn-primary new-btn">Apply »</button></div>`;
        win.querySelector<HTMLElement>('.btn-primary.new-btn')!.onclick = clickedStale;
      };
    };
    const [recTab, appTab] = Array.from(document.querySelectorAll<HTMLElement>('.tab'));
    recTab.onclick = () => { appliedTab = false; render(); };
    appTab.onclick = () => { appliedTab = true; render(); };
    appliedTab = true;
    render();
    const d = deps({
      submit: vi.fn(async () => {
        // Simulate AngularJS replacing the button node during submit() round-trip.
        const fresh = document.createElement('button');
        fresh.className = 'btn-primary new-btn';
        fresh.textContent = 'Apply »';
        fresh.onclick = () => {
          clickedFresh();
          fresh.textContent = 'Applied';
        };
        win.querySelector('.btn-primary.new-btn')?.replaceWith(fresh);
      }),
    });
    expect(await workInstahyre(document, d)).toBe('done');
    expect(clickedStale).not.toHaveBeenCalled();
    expect(clickedFresh).toHaveBeenCalledTimes(1);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });

  it('opens modals with short descriptions and minor title differences, closes aria-label icon popups, and uses proper waits', async () => {
    const sleeps: number[] = [];
    let applied = false;
    let iconClosed = false;
    let appliedTab = true;
    document.title = 'Opportunities';
    document.body.innerHTML = `
      <a href="/candidate/inbox/">Inbox</a>
      <div class="tab">Recommended jobs 1</div>
      <div class="tab">Applied jobs 0</div>
      <div id="popup" class="modal-content"><button class="close" aria-label="Close"><svg></svg></button></div>
      <div id="list"></div>
      <div id="win"></div>`;
    const list = document.getElementById('list')!;
    const win = document.getElementById('win')!;
    document.querySelector<HTMLElement>('.close')!.onclick = () => {
      iconClosed = true;
      document.getElementById('popup')?.remove();
    };
    const render = () => {
      if (appliedTab) {
        list.innerHTML = applied ? '<a id="employer-profile-opportunity"><h2 class="company-name">AcmeCorp - Backend Engineer</h2><div class="action-links">Applied</div></a>' : '';
        return;
      }
      list.innerHTML = '<a id="employer-profile-opportunity"><h2 class="company-name">AcmeCorp - Backend Engineer</h2><div class="action-links"><button class="btn-interested">View job »</button></div></a>';
      list.querySelector<HTMLElement>('.btn-interested')!.onclick = () => {
        win.innerHTML = '<div class="application-modal-wrap"><div class="profile-info"><h1>Backend Engineer (Node/Go)</h1><h2 class="company-name">AcmeCorp Pvt Ltd</h2></div><div id="job-description">Short JD</div><button class="btn-primary new-btn">Apply</button></div>';
        win.querySelector<HTMLElement>('.btn-primary.new-btn')!.onclick = () => {
          applied = true;
          win.innerHTML = '<div class="modal show"><p>Successfully applied!</p><button aria-label="Close" class="close"></button></div>';
          win.querySelector<HTMLElement>('button.close')!.onclick = () => { win.innerHTML = ''; };
        };
      };
    };
    const [recTab, appTab] = Array.from(document.querySelectorAll<HTMLElement>('.tab'));
    recTab.onclick = () => { appliedTab = false; render(); };
    appTab.onclick = () => { appliedTab = true; render(); };
    render();
    const d = deps({ sleep: async (ms) => { sleeps.push(ms); } });
    expect(await workInstahyre(document, d)).toBe('done');
    expect(iconClosed).toBe(true);
    expect(applied).toBe(true);
    expect(sleeps).toContain(1000);
    expect(sleeps).toContain(1500);
    expect(sleeps).toContain(2000);
    expect(d.report).toHaveBeenCalledWith('a1', { outcome: 'submitted' });
  });
});

it('judges a job by the user’s own rules', () => {
  const job: OpenJob = { title: 'Backend Engineer', company: 'Acme', location: 'Pune', text: `Experience: 3-5 Years of experience. ${GOOD}`, apply: null };
  expect(fits(job, facts)).toBe(true);
  expect(fits({ ...job, text: `Experience: 8-10 Years of experience. ${GOOD}` }, facts)).toBe(false);
  expect(fits({ ...job, text: `${GOOD} Some sales work.` }, facts)).toBe(false);
  expect(fits(job, { ...facts, profile: null })).toBe(false);
  site({ applied: [acme] });
  expect(readCards(document)[0]).toMatchObject({ company: 'Acme', title: 'Backend Engineer', applied: true, open: null });
  expect(worthOpening(readCards(document)[0], facts, { seen: new Set(), companies: new Set() }, true)).toBe(false);
});

it('tells signed in from signed out', () => {
  expect(signedIn(document, '/login/')).toBe(false);
  expect(signedIn(document, '/')).toBe(null);
  site({});
  expect(signedIn(document, '/candidate/opportunities/')).toBe(true);
});

it('reads the user’s own profile without pay or diversity details', () => {
  document.body.innerHTML = `<div id="job-preferences">Job Preferences\nEdit\nCurrent Salary Rs. 10 LPA\nCan start working 1 month after accepting offer</div>
    <div id="skills"><h6>Skills</h6><p><span>Go</span></p><p><span>Kafka</span></p>Current role is Backend Development</div>
    <div id="current_company_designation">Software Engineer at Acme, five years in software</div><div id="diversity-info">Private</div>`;
  const mine = readOwnProfile(document)!;
  expect(mine.skills).toEqual(['Go', 'Kafka']);
  expect(mine.text).toContain('Can start working 1 month');
  expect(mine.text).not.toMatch(/LPA|Private|Edit/);
  document.body.innerHTML = '<div id="skills">Loading</div>';
  expect(readOwnProfile(document)).toBe(null);
});

it('ignores #job-description applied phrases, stale notices, and bad apply labels', () => {
  document.body.innerHTML = `
    <div class="application-modal-wrap">
      <div id="job-description">You have applied science experience. Already applied candidates need not re-apply.</div>
      <div class="alert">Already applied to an earlier job</div>
      <button class="btn-primary new-btn">Apply later</button>
      <a href="https://linkedin.com">Apply via LinkedIn</a>
    </div>`;
  const prior = new Set(['Already applied to an earlier job']);
  expect(modalShowsApplied(document, prior)).toBe(false);
  expect(findApplyButton(document)).toBeNull();
});

it('finds Apply in modal-footer sibling outside .application-modal-wrap (Superlaw layout)', () => {
  document.body.innerHTML = `
    <div class="modal show">
      <div class="application-modal-wrap">
        <div class="profile-info"><h1>Sr. .Backend Engineer</h1><h2 class="company-name">Superlaw</h2></div>
        <div id="job-description">${GOOD}</div>
      </div>
      <div class="modal-footer">
        <button>Not interested</button>
        <div role="button" class="btn btn-primary new-btn">Apply</div>
      </div>
    </div>`;
  const job = readOpenJob(document);
  expect(job?.title).toBe('Sr. .Backend Engineer');
  expect(job?.company).toBe('Superlaw');
  expect(job?.apply?.textContent?.trim()).toBe('Apply');
});
