import { describe, it, expect } from 'vitest';
import type { PolicySettings } from '../autopilot/autopilot-policy';
import { ScheduleCandidate, selectActions } from './autopilot-selection';

const settings = (over: Partial<PolicySettings> = {}): PolicySettings => ({
  mode: 'full_auto',
  paused: false,
  minMatchScore: 60,
  autoApplyThreshold: 85,
  dailyCap: 3,
  perPlatformDailyCap: {},
  companyCooldownDays: 30,
  activeHoursStart: 9,
  activeHoursEnd: 18,
  activeDays: [1, 2, 3, 4, 5],
  timezone: 'UTC',
  includeCompanies: [],
  excludeCompanies: [],
  includeKeywords: [],
  excludeKeywords: [],
  ...over,
});

const WED_NOON = new Date('2026-11-18T12:00:00Z');
const SAT_NOON = new Date('2026-11-21T12:00:00Z');

let n = 0;
const cand = (over: Partial<ScheduleCandidate> = {}): ScheduleCandidate => {
  n++;
  return {
    applicationId: `a${n}`,
    matchScore: 90,
    matchSource: 'ai',
    companyId: `c${n}`,
    companyName: `Co${n}`,
    title: 'Engineer',
    description: 'desc',
    platform: 'greenhouse',
    dismissed: false,
    approvalPending: false,
    awaitingAi: false,
    approved: false,
    ...over,
  };
};
const none = { appliedToday: 0, appliedTodayByPlatform: {} };

describe('selectActions', () => {
  it('applies best matches first and stops at the daily cap', () => {
    const cs = [cand({ matchScore: 70 }), cand({ matchScore: 95 }), cand({ matchScore: 80 }), cand({ matchScore: 90 })];
    const acts = selectActions(settings({ dailyCap: 2 }), cs, none, {}, WED_NOON);
    expect(acts.filter((a) => a.decision === 'apply').map((a) => a.applicationId)).toEqual([cs[1].applicationId, cs[3].applicationId]);
  });

  it('takes jobs posted in the last week before better matches that are older, after the place', () => {
    const ago = (days: number) => new Date(WED_NOON.getTime() - days * 86_400_000);
    const list = [cand({ applicationId: 'old', matchScore: 99, postedAt: ago(40) }), cand({ applicationId: 'new', matchScore: 70, postedAt: ago(2) }), cand({ applicationId: 'unknown', matchScore: 80 }), cand({ applicationId: 'abroad', placeRank: 1, postedAt: ago(1) })];
    expect(selectActions(settings({ dailyCap: 9 }), list, { appliedToday: 0, appliedTodayByPlatform: {} }, {}, WED_NOON).map((x) => x.applicationId)).toEqual(['new', 'old', 'unknown', 'abroad']);
  });

  it('counts what was already applied today (and in flight) against the caps', () => {
    const acts = selectActions(settings({ dailyCap: 3 }), [cand(), cand(), cand()], { appliedToday: 2, appliedTodayByPlatform: {} }, {}, WED_NOON);
    expect(acts).toHaveLength(1);
  });

  it('respects per-platform caps using the running counters', () => {
    const cs = [cand({ platform: 'lever' }), cand({ platform: 'lever' }), cand({ platform: 'ashby' })];
    const acts = selectActions(settings({ dailyCap: 10, perPlatformDailyCap: { lever: 1 } }), cs, none, {}, WED_NOON);
    expect(acts.map((a) => a.applicationId)).toEqual([cs[0].applicationId, cs[2].applicationId]);
  });

  it('caps enqueues per tick', () => {
    const cs = Array.from({ length: 8 }, () => cand());
    const acts = selectActions(settings({ dailyCap: 50 }), cs, none, {}, WED_NOON, { maxApply: 5, maxApproval: 10 });
    expect(acts.filter((a) => a.decision === 'apply')).toHaveLength(5);
  });

  it('defers everything outside active hours/days (no actions)', () => {
    expect(selectActions(settings(), [cand()], none, {}, SAT_NOON)).toEqual([]);
  });

  it('skips candidates the policy rejects, with the reason', () => {
    const acts = selectActions(settings(), [cand({ matchScore: 40 }), cand({ companyName: 'Evil Corp' })], none, {}, WED_NOON);
    expect(acts.map((a) => a.decision)).toEqual(['apply', 'skip']); // best match first
    const skip = selectActions(settings({ excludeCompanies: ['Evil Corp'] }), [cand({ companyName: 'Evil Corp' })], none, {}, WED_NOON);
    expect(skip[0]).toMatchObject({ decision: 'skip', reason: expect.stringContaining('excluded') });
  });

  it('review mode asks for approval; auto_threshold asks only below the threshold', () => {
    const review = selectActions(settings({ mode: 'review' }), [cand()], none, {}, WED_NOON);
    expect(review[0].decision).toBe('ask_approval');
    const thr = selectActions(settings({ mode: 'auto_threshold' }), [cand({ matchScore: 95 }), cand({ matchScore: 70 })], none, {}, WED_NOON);
    expect(thr.map((a) => a.decision)).toEqual(['apply', 'ask_approval']);
  });

  it('never asks again when an approval is open or was dismissed', () => {
    expect(selectActions(settings({ mode: 'review' }), [cand({ approvalPending: true })], none, {}, WED_NOON)).toEqual([]);
    expect(selectActions(settings({ mode: 'full_auto' }), [cand({ dismissed: true })], none, {}, WED_NOON)).toEqual([]);
  });

  it('applies without the answer once the settings no longer need one', () => {
    expect(selectActions(settings({ mode: 'full_auto' }), [cand({ approvalPending: true })], none, {}, WED_NOON)).toMatchObject([{ decision: 'apply' }]);
  });

  it('waits for AI instead of asking about a rules-only score', () => {
    expect(selectActions(settings({ mode: 'full_auto' }), [cand({ matchSource: 'rules', awaitingAi: true })], none, {}, WED_NOON)).toEqual([]);
    expect(selectActions(settings({ mode: 'full_auto' }), [cand({ matchSource: 'rules' })], none, {}, WED_NOON)).toMatchObject([{ decision: 'ask_approval' }]);
  });

  it('an already-approved application is applied (caps still enforced)', () => {
    const c = cand({ approved: true });
    expect(selectActions(settings({ mode: 'review' }), [c], none, {}, WED_NOON)[0]).toMatchObject({ decision: 'apply' });
    expect(selectActions(settings({ mode: 'review', dailyCap: 1 }), [cand({ approved: true })], { appliedToday: 1, appliedTodayByPlatform: {} }, {}, WED_NOON)).toEqual([]);
  });

  it('a second job at the same company in one tick hits the cooldown instead of double-applying', () => {
    const a = cand({ companyId: 'same', companyName: 'Same Co', matchScore: 95 });
    const b = cand({ companyId: 'same', companyName: 'Same Co', matchScore: 90 });
    const acts = selectActions(settings(), [a, b], none, {}, WED_NOON);
    expect(acts.map((x) => x.decision)).toEqual(['apply']); // the other one waits, it is not thrown away
  });

  it('honors lastApplied cooldown from history and paused settings', () => {
    const c = cand();
    const recent = { [c.companyId]: new Date('2026-11-10T00:00:00Z') };
    expect(selectActions(settings(), [c], none, recent, WED_NOON)).toEqual([]);
    expect(selectActions(settings({ paused: true }), [cand()], none, {}, WED_NOON)).toEqual([]);
  });

  it('does not mutate the caller-supplied counters', () => {
    const counters = { appliedToday: 0, appliedTodayByPlatform: {} as Record<string, number> };
    selectActions(settings(), [cand(), cand()], counters, {}, WED_NOON);
    expect(counters).toEqual({ appliedToday: 0, appliedTodayByPlatform: {} });
  });

  it('keeps a company’s place for its job at home while AI still has to score that one', () => {
    const home = cand({ companyId: 'acme', awaitingAi: true, placeRank: 0 });
    const abroad = cand({ companyId: 'acme', placeRank: 2 });
    const other = cand({ placeRank: 2 });
    const run = (over = {}) => selectActions(settings(over), [home, abroad, other], { appliedToday: 0, appliedTodayByPlatform: {} }, {}, WED_NOON).map((a) => a.applicationId);
    expect(run()).toEqual([other.applicationId]);
    expect(run({ companyCooldownDays: 0 })).toEqual([abroad.applicationId, other.applicationId]);
  });
});
