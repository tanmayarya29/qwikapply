import { describe, expect, it } from 'vitest';
import { computeInsights, InsightApp, weekStartUtc } from './insights.math';

const d = (s: string) => new Date(s + 'T12:00:00Z');
const NOW = d('2026-11-17'); // Tuesday; week starts 2026-11-16

const app = (o: Partial<InsightApp>): InsightApp => ({
  status: 'submitted', appliedAt: null, submitAttemptedAt: null, lastError: null, updatedAt: NOW, resumeId: null, timeline: [], ...o,
});

const fixture: InsightApp[] = [
  app({ status: 'matched' }),
  app({ status: 'needs_input' }),
  app({ status: 'submitted', appliedAt: d('2026-11-10'), resumeId: 'r1', resumeName: 'A', platform: 'greenhouse', company: 'Acme' }),
  app({ status: 'interviewing', appliedAt: d('2026-11-03'), resumeId: 'r1', resumeName: 'A', platform: 'greenhouse', company: 'Acme',
    timeline: [{ status: 'interviewing', createdAt: d('2026-11-07') }] }),
  app({ status: 'rejected', appliedAt: d('2026-11-01'), resumeId: 'r2', resumeName: 'B', platform: 'lever', company: 'Beta',
    timeline: [{ status: 'submitted', createdAt: d('2026-11-01') }, { status: 'rejected', createdAt: d('2026-11-08') }] }),
  app({ status: 'offered', appliedAt: d('2026-09-01'), resumeId: 'r2', resumeName: 'B', platform: 'lever', company: 'Beta', updatedAt: d('2026-09-11') }),
];

describe('weekStartUtc', () => {
  it('returns Monday', () => {
    expect(weekStartUtc(d('2026-11-15')).toISOString().slice(0, 10)).toBe('2026-11-09'); // Sunday
    expect(weekStartUtc(d('2026-11-16')).toISOString().slice(0, 10)).toBe('2026-11-16');
  });
});

describe('computeInsights', () => {
  const r = computeInsights(fixture, NOW);

  it('builds the funnel', () => {
    expect(r.funnel).toEqual({ matched: 6, applied: 4, interviewing: 1, offer: 1, rejected: 1, needsYou: 1 });
  });
  it('leaves applications that were probably sent out of "needs you"', () => {
    const pressed = { status: 'needs_input', submitAttemptedAt: NOW };
    const apps = [app({ ...pressed, lastError: 'submit_unconfirmed' }), app({ ...pressed, lastError: 'requires_extension' }), app({ ...pressed, lastError: 'submit_rejected' })];
    expect(computeInsights(apps, NOW).funnel.needsYou).toBe(1);
  });
  it('computes response rate', () => {
    expect(r.responseRate).toBe(0.75);
  });
  it('computes median days using timeline, falling back to updatedAt', () => {
    // interviewing 4d, rejected 7d, offered fallback 10d -> median 7
    expect(r.medianDaysToResponse).toBe(7);
  });
  it('groups by resume and platform', () => {
    expect(r.byResume.find((x) => x.resumeId === 'r2')).toMatchObject({ applied: 2, responses: 2, rate: 1 });
    expect(r.byResume.find((x) => x.resumeId === 'r1')).toMatchObject({ applied: 2, responses: 1, rate: 0.5 });
    expect(r.byPlatform.find((x) => x.platform === 'lever')).toMatchObject({ applied: 2, responses: 2 });
  });
  it('buckets 12 weeks including empty ones', () => {
    expect(r.weekly).toHaveLength(12);
    expect(r.weekly[11].weekStart).toBe('2026-11-16');
    const w = (s: string) => r.weekly.find((x) => x.weekStart === s)!;
    expect(w('2026-11-09')).toMatchObject({ applied: 1, responses: 0 });
    expect(w('2026-11-02')).toMatchObject({ applied: 1, responses: 2 }); // responses on Sat 11-07 and Sun 11-08
    expect(r.weekly.filter((x) => x.applied === 0 && x.responses === 0).length).toBeGreaterThan(5);
  });
  it('ranks top companies', () => {
    expect(r.topCompanies[0].applied).toBe(2);
    expect(r.topCompanies.length).toBeLessThanOrEqual(5);
  });
  it('handles empty input', () => {
    const e = computeInsights([], NOW);
    expect(e.responseRate).toBe(0);
    expect(e.medianDaysToResponse).toBeNull();
    expect(e.weekly).toHaveLength(12);
  });
});
