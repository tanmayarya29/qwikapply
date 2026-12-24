import { describe, expect, it } from 'vitest';
import { describeLimits, gapMs, mayOverlap, mayStart, tabsFrom, pickNextTask, reconcileEnabled, setServerAutoConsent } from './auto';
import { vi } from 'vitest';
import type { Task } from './types';

const t = (over: Partial<Task> = {}): Task => ({
  applicationId: 'a', jobTitle: 'Eng', company: 'Acme', url: 'https://www.linkedin.com/jobs/view/1', platform: 'linkedin',
  autoSubmit: { allowed: true, code: 'ok', reason: '' }, ...over,
});

describe('pickNextTask', () => {
  it('takes only linkedin tasks the server allowed', () => {
    expect(pickNextTask([t({ autoSubmit: { allowed: false, code: 'defer', reason: '' } }), t({ platform: 'workday' }), t({ applicationId: 'ok' })])?.applicationId).toBe('ok');
    expect(pickNextTask([t({ autoSubmit: undefined })])).toBeNull();
  });
  it('refuses a non-linkedin URL even if labelled linkedin', () => {
    expect(pickNextTask([t({ url: 'https://evil.example.com/linkedin.com/jobs' })])).toBeNull();
  });
});

describe('gapMs', () => {
  it('stays within the window and defaults to 4-7 minutes', () => {
    expect(gapMs(undefined, () => 0)).toBe(240_000);
    expect(gapMs(undefined, () => 1)).toBe(420_000);
    expect(gapMs({ min: 10, max: 5 }, () => 0.5)).toBe(60_000);
  });
});

describe('mayStart', () => {
  const base = { enabled: true, paused: false, running: false, nextAt: null, now: 1000 };
  it('requires enabled, not paused, idle, and the gap elapsed', () => {
    expect(mayStart(base)).toBe(true);
    expect(mayStart({ ...base, enabled: false })).toBe(false);
    expect(mayStart({ ...base, paused: true })).toBe(false);
    expect(mayStart({ ...base, running: true })).toBe(false);
    expect(mayStart({ ...base, nextAt: 2000 })).toBe(false);
    expect(mayStart({ ...base, nextAt: 1000 })).toBe(true);
  });
});

describe('auto-apply server opt-in', () => {
  it('toggle calls the endpoint and returns the server-confirmed state', async () => {
    const post = vi.fn(async (enabled: boolean) => ({ enabled }));
    await expect(setServerAutoConsent(post, true)).resolves.toBe(true);
    await expect(setServerAutoConsent(post, false)).resolves.toBe(false);
    expect(post.mock.calls).toEqual([[true], [false]]);
  });
  it('does not enable locally when the server call fails', async () => {
    const post = vi.fn(async () => { throw new Error('boom'); });
    await expect(setServerAutoConsent(post, true)).rejects.toThrow('boom');
  });
  it('does not enable when the server does not confirm', async () => {
    await expect(setServerAutoConsent(async () => ({ enabled: false }), true)).resolves.toBe(false);
  });
  it('server wins on sync', () => {
    expect(reconcileEnabled(true, false)).toBe(false);
    expect(reconcileEnabled(false, true)).toBe(true);
    expect(reconcileEnabled(true, true)).toBeNull();
    expect(reconcileEnabled(undefined, false)).toBeNull();
    expect(reconcileEnabled(true, undefined)).toBeNull();
  });
});

describe('extensionTabs helpers', () => {
  it('only an explicit 2 allows overlap', () => {
    expect(tabsFrom(2)).toBe(2);
    expect([tabsFrom(1), tabsFrom(undefined), tabsFrom(3), tabsFrom('2')]).toEqual([1, 1, 1, 1]);
    expect(mayOverlap(2)).toBe(true);
    expect(mayOverlap(1)).toBe(false);
    expect(mayOverlap(undefined)).toBe(false);
  });
});

describe('describeLimits (read-only popup lines from the server)', () => {
  const info = { appliedToday: 0, appliedTodayTotal: 0, dailyCap: 10, linkedinCap: 25, paused: false, dryRun: false, minGapSeconds: { min: 600, max: 1050 }, extensionTabs: 2 };
  const scan = { maxScansPerDay: 5, minGapMinutes: 180, maxPagesPerSearch: 2 };
  it('uses the server numbers (the general daily cap still bounds the LinkedIn cap)', () => {
    expect(describeLimits(info, scan)).toEqual([
      'LinkedIn applying: up to 10 a day, about 10 min to 18 min apart',
      'Browser tabs: 2 (a scan can run while applying)',
      'Scans: up to 5 a day, at least 3 h apart, 2 pages per search',
    ]);
  });
  it('shows LinkedIn applying as off and one tab', () => {
    const lines = describeLimits({ ...info, linkedinApplyEnabled: false, extensionTabs: 1 }, null);
    expect(lines[0]).toContain('off');
    expect(lines[1]).toBe('Browser tabs: 1 (one thing at a time)');
    expect(lines).toHaveLength(2);
  });
  it('shows nothing before the server has answered', () => expect(describeLimits(null, null)).toEqual([]));
});
