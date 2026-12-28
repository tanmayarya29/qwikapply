import { describe, expect, it, vi } from 'vitest';
import type { SiteFacts } from '../shared/sites';
import { boardFits, boardSignedIn, boardWall, boardWorthOpening, readBoardCards, readBoardJob, readBoardProfile, workBoardSite } from './board-site';

const facts = (o: Partial<SiteFacts> = {}): SiteFacts => ({
  sites: [{ site: 'naukri', available: true, enabled: true, allowed: true, reason: '', nextAllowedAt: null, startedToday: 0, dailyLimit: 1000, signedIn: true, checkedAt: null }],
  profile: { skills: ['nodejs', 'postgresql', 'aws'], roles: ['Backend Engineer'], years: 4 },
  rules: { excludeKeywords: ['sales'], includeKeywords: [], maxYearsRequired: 4, graduationYears: [] },
  ...o,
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

  it('reads job details and checks fit', () => {
    document.body.innerHTML = `
      <h1>Backend Engineer</h1>
      <div class="jd-header-comp-name">Acme</div>
      <div class="jd-header-loc">Remote</div>
      <div class="job-desc">We need a backend engineer who builds services with Node.js, PostgreSQL and AWS every day.</div>
      <button>Apply</button>`;
    const job = readBoardJob(document, 'https://www.naukri.com/job-listings-backend-123');
    expect(job).not.toBeNull();
    expect(job?.apply).not.toBeNull();
    expect(boardFits(job!, facts())).toBe(true);
  });

  it('reads profile text without pay details', () => {
    document.body.innerHTML = '<main>Backend Engineer building TypeScript and Node services for three years.\nExpected CTC: 20 LPA\nEdit\n<div class="skills"><span>TypeScript</span><span>Node</span></div></main>';
    const p = readBoardProfile(document);
    expect(p?.text).not.toMatch(/CTC|LPA|Edit/);
    expect(p?.skills).toEqual(['TypeScript', 'Node']);
  });

  it('claims submit before clicking Apply and reports submitted on confirmation', async () => {
    document.body.innerHTML = `
      <h1>Backend Engineer</h1>
      <div class="jd-header-comp-name">Acme</div>
      <div class="jd-header-loc">Pune</div>
      <div class="job-desc">We need a backend engineer who builds services with Node.js, PostgreSQL and AWS every day.</div>
      <button id="apply">Apply</button>`;
    const order: string[] = [];
    document.getElementById('apply')!.onclick = () => {
      order.push('click');
      const done = document.createElement('p');
      done.textContent = 'Successfully applied!';
      document.body.append(done);
    };
    const report = vi.fn(async () => undefined);
    const end = await workBoardSite(document, 'https://www.naukri.com/job-listings-backend-123', {
      site: 'naukri',
      facts: facts(),
      seen: [],
      sleep: async () => undefined,
      saw: async () => undefined,
      start: async () => 'app-1',
      allowed: async () => true,
      submit: async () => void order.push('submit'),
      report,
      answers: async () => [],
      say: () => undefined,
    });
    expect(end).toBe('done');
    expect(order).toEqual(['submit', 'click']);
    expect(report).toHaveBeenCalledWith('app-1', { outcome: 'submitted' });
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
