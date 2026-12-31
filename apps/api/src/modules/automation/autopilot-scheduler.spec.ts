import { describe, it, expect, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { AutopilotSchedulerService, startOfLocalDay } from './autopilot-scheduler.service';

const baseSettings = {
  userId: 'u1', mode: 'full_auto', paused: false, minMatchScore: 60, autoApplyThreshold: 85, dailyCap: 5,
  perPlatformDailyCap: {}, companyCooldownDays: 30, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5],
  timezone: 'UTC', includeCompanies: [], excludeCompanies: [], includeKeywords: [], excludeKeywords: [],
};
const row = (id: string, score: number, over: any = {}) => ({
  id, matchScore: score, matchSource: 'ai',
  job: { companyId: `c-${id}`, company: { name: `Co ${id}` }, title: 'Eng', description: 'd', platform: 'greenhouse', url: 'https://x', ...over.job },
  inboxItems: over.inboxItems ?? [],
  updatedAt: over.updatedAt ?? new Date('2026-11-18T08:00:00Z'),
});

function build(rows: any[], settings: any = baseSettings, parked: any[] = [], prefs: any = null, waiting = 0, country: string | null = null) {
  // The scheduler asks for jobs at home first, then for the rest.
  const inPlace = (all: any[], where: any) =>
    country ? all.filter((r) => !!r.job.countries?.includes(country.toLowerCase()) === !!where.AND) : all;
  const prisma: any = {
    inboxItem: { count: vi.fn(async (a: any) => (a.where.status === 'open' ? waiting : 0)) },
    jobPreference: { findUnique: vi.fn(async () => prefs) },
    applicationProfile: { findUnique: vi.fn(async () => ({ country })) },
    autopilotSettings: { findMany: vi.fn(async (a: any) => (a.where.paused === false && !settings.paused ? [settings] : [])) },
    application: {
      findMany: vi.fn(async (a: any) => {
        if (a.where.status === 'matched') return inPlace(rows, a.where).slice(0, a.take);
        if (a.where.status === 'needs_input') return inPlace(parked, a.where).slice(0, a.take);
        return []; // counters / lastApplied
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    applicationTimeline: { create: vi.fn(async () => ({})) },
  };
  const applications: any = { enqueueApply: vi.fn(async () => ({ jobId: 'x', platform: 'greenhouse' })) };
  const parking: any = { parkApproval: vi.fn(async () => ({})) };
  const ephemeral: any = { acquireLock: vi.fn(async () => true) };
  const svc = new AutopilotSchedulerService(prisma, applications, parking, ephemeral);
  return { svc, prisma, applications, parking, ephemeral };
}
const WED = new Date('2026-11-18T12:00:00Z');

describe('AutopilotSchedulerService', () => {
  it('leaves out forms that need the user while enough of those are waiting', async () => {
    const where = async (waiting: number) => {
      const t = build([], baseSettings, [], null, waiting);
      await t.svc.runOnce(WED);
      return t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w.status === 'matched');
    };
    expect(await where(0)).not.toHaveProperty('needsYouCheckedAt');
    expect(await where(20)).toMatchObject({ needsYouCheckedAt: null });
  });

  it('only reads unpaused users and enqueues system-initiated runs best-first', async () => {
    const t = build([row('a', 95), row('b', 90)]);
    const s = await t.svc.runOnce(WED);
    expect(t.prisma.autopilotSettings.findMany).toHaveBeenCalledWith({ where: { paused: false } });
    expect(s.applied).toBe(2);
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['a', 'b']);
    // third arg absent: NOT user initiated
    expect(t.applications.enqueueApply.mock.calls.every((c: any[]) => c.length === 2)).toBe(true);
  });

  it('sends jobs in the user’s own country first, then remote from anywhere, then abroad with a visa, whatever the score', async () => {
    const at = (id: string, score: number, job: any) => row(id, score, { job });
    const t = build([
      at('listed', 99, { countries: ['germany'], company: { name: 'L', sponsorCountries: ['germany'] } }),
      at('offered', 95, { countries: ['germany'], sponsorship: 'offered' }),
      at('anywhere', 80, { countries: ['worldwide'] }),
      at('home', 62, { countries: ['india'] }),
      at('home-best', 70, { countries: ['india', 'united states'] }),
    ], baseSettings, [], null, 0, 'India');
    await t.svc.runOnce(WED);
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['home-best', 'home', 'anywhere', 'offered', 'listed']);
  });

  it('never lets higher-scoring jobs abroad crowd out the ones at home', async () => {
    const abroad = Array.from({ length: 500 }, (_, i) => row(`x${i}`, 99, { job: { countries: ['germany'] } }));
    const t = build([...abroad, row('home', 61, { job: { countries: ['india'] } })], baseSettings, [], null, 0, 'India');
    await t.svc.runOnce(WED);
    expect(t.applications.enqueueApply.mock.calls[0][0]).toBe('home');
  });

  it('skips (not_eligible) jobs whose posting asks for more experience than the user allows, before anything is queued', async () => {
    const t = build(
      [
        row('a', 95, { job: { description: 'Minimum 4 years of experience required' } }),
        row('b', 90, { job: { description: '0-1 years of experience' } }),
        row('c', 85, { job: { title: 'Senior Engineer', description: '' } }),
      ],
      baseSettings, [], { maxYearsRequired: 1, graduationYears: [] },
    );
    const s = await t.svc.runOnce(WED);
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['b']);
    expect(s.skipped).toBe(2);
    const skips = t.prisma.application.updateMany.mock.calls.filter((c: any[]) => c[0].data.lastError === 'not_eligible');
    expect(skips.map((c: any[]) => c[0].where.id)).toEqual(['a', 'c']);
    expect(skips[0][0].data).toMatchObject({ status: 'skipped', stateMachineState: 'skipped' });
    expect(t.prisma.applicationTimeline.create.mock.calls[0][0].data.details).toBe('Skipped: asks for 4+ years of experience (you set a limit of 1)');
  });

  it('applies no eligibility check without limits (fail-open)', async () => {
    const t = build([row('a', 95, { job: { description: 'Minimum 9 years of experience' } })]);
    await t.svc.runOnce(WED);
    expect(t.applications.enqueueApply).toHaveBeenCalledTimes(1);
  });

  it('serverApplyEnabled=false queues no ATS applications but still hands login-walled platforms to the extension flow', async () => {
    const t = build([row('a', 95), row('b', 90, { job: { platform: 'linkedin' } })], { ...baseSettings, serverApplyEnabled: false });
    const s = await t.svc.runOnce(WED);
    expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['b']);
    expect(s.applied).toBe(1);
    expect(s.skipped).toBe(0);
  });
  it('serverApplyEnabled=false does not resume parked ATS runs; true (or unset) does', async () => {
    const parked = [{
      id: 'p1', matchScore: 90, matchSource: 'ai', updatedAt: new Date('2026-11-18T08:00:00Z'),
      job: { companyId: 'c1', company: { name: 'Co' }, title: 'Eng', description: 'd', platform: 'greenhouse' },
      inboxItems: [{ kind: 'question', status: 'answered', response: {}, resolvedAt: new Date('2026-11-18T09:00:00Z') }],
    }];
    const off = build([], { ...baseSettings, serverApplyEnabled: false }, parked);
    await off.svc.runOnce(WED);
    expect(off.applications.enqueueApply).not.toHaveBeenCalled();
    const on = build([], baseSettings, parked);
    await on.svc.runOnce(WED);
    expect(on.applications.enqueueApply).toHaveBeenCalledTimes(1);
  });

  it('queries only matched, scored, not-yet-attempted, active-job applications', async () => {
    const t = build([]);
    await t.svc.runOnce(WED);
    const where = t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w.status === 'matched');
    expect(where).toMatchObject({ userId: 'u1', status: 'matched', matchScore: { not: null }, submitAttemptedAt: null });
    expect(where.job).toEqual({ isActive: true, platform: { notIn: ['himalayas', 'jobicy', 'remoteok', 'platsbanken', 'remotive', 'weworkremotely', 'arbeitnow', 'recruitee', 'personio', 'usajobs', 'adzuna', 'themuse', 'linkedin_post', 'job_alert'] } });
  });

  it('leaves out companies applied to within the cooldown, and only those', async () => {
    const t = build([]);
    const matched = t.prisma.application.findMany.getMockImplementation();
    t.prisma.application.findMany.mockImplementation(async (a: any) => (a.where.OR?.[0]?.appliedAt?.gt ? [{ job: { companyId: 'c-sent' } }] : matched(a)));
    await t.svc.runOnce(WED);
    const calls = t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where);
    expect(calls.find((w: any) => w.status === 'matched').job.companyId).toEqual({ notIn: ['c-sent'] });
    // Forms that stopped (needs_input, failed) are not in the question.
    expect(calls.find((w: any) => w.OR?.[0]?.appliedAt?.gt).OR).toEqual([
      { appliedAt: { gt: new Date(WED.getTime() - 30 * 86_400_000) } },
      { status: { in: ['queued', 'applying'] } },
      { submitAttemptedAt: { gt: new Date(WED.getTime() - 30 * 86_400_000) }, lastError: 'submit_unconfirmed' },
    ]);
  });

  it('leaves a company alone once two of its forms wait for the user', async () => {
    const t = build([]);
    const list = t.prisma.application.findMany.getMockImplementation();
    const at = (companyId: string) => ({ job: { companyId } });
    t.prisma.application.findMany.mockImplementation(async (a: any) => (a.where.OR?.[0]?.inboxItems ? [at('affirm'), at('affirm'), at('okta')] : list(a)));
    await t.svc.runOnce(WED);
    const matched = t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w.status === 'matched');
    expect(matched.job.companyId).toEqual({ notIn: ['affirm'] });
  });

  it('counts forms set aside for the user only while no more can be handed over', async () => {
    const asked = async (waiting: number) => {
      const t = build([], baseSettings, [], null, waiting);
      await t.svc.runOnce(WED);
      return t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w.OR?.[0]?.inboxItems).OR;
    };
    expect(await asked(0)).toHaveLength(1);
    expect((await asked(20))[1]).toEqual({ status: 'matched', needsYouCheckedAt: { not: null } });
  });

  it('closes an open approval request when autopilot applies without needing it', async () => {
    const t = build([row('a', 95, { inboxItems: [{ status: 'open', response: null }] })]);
    t.prisma.inboxItem.updateMany = vi.fn();
    expect((await t.svc.runOnce(WED)).applied).toBe(1);
    expect(t.prisma.inboxItem.updateMany.mock.calls[0][0].where).toMatchObject({ applicationId: 'a', kind: 'approval', status: 'open' });
  });

  it('review mode creates an approval request once (open approvals are excluded next tick)', async () => {
    const t = build([row('a', 95), row('b', 92, { inboxItems: [{ status: 'open', response: null }] })], { ...baseSettings, mode: 'review' });
    const s = await t.svc.runOnce(WED);
    expect(s.askedApproval).toBe(1);
    expect(t.parking.parkApproval).toHaveBeenCalledTimes(1);
    expect(t.parking.parkApproval.mock.calls[0][1].id).toBe('a');
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
  });

  it('skips with the policy reason and sets status + state coherently (skipped)', async () => {
    const t = build([row('a', 30)]);
    const s = await t.svc.runOnce(WED);
    expect(s.skipped).toBe(1);
    expect(t.prisma.application.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', userId: 'u1', status: 'matched' },
      data: { status: 'skipped', stateMachineState: 'skipped', lastError: expect.stringContaining('below your minimum'), nextRetryAt: null },
    });
  });

  it('holds jobs whose country is unknown when the user wants sponsored jobs only, new and parked alike', async () => {
    const t = build([], baseSettings, [], { abroadIfSponsored: true });
    t.prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    await t.svc.runOnce(WED);
    const asked = (status: string) => t.prisma.application.findMany.mock.calls.map((c: any[]) => c[0].where).find((w: any) => w.status === status).job;
    expect(asked('matched').AND[0]).toEqual({ countries: { isEmpty: false } });
    expect(asked('needs_input').countries).toEqual({ isEmpty: false });
    const off = build([]);
    await off.svc.runOnce(WED);
    expect(JSON.stringify(off.prisma.application.findMany.mock.calls)).not.toContain('countries');
  });

  describe('resume step for parked runs whose item was resolved', () => {
    const answered = (at: string, kind = 'question', response: any = { answers: {} }) => ({ kind, status: 'answered', response, resolvedAt: new Date(at) });

    it('re-enqueues a needs_input row with no open item and a question answered after the park', async () => {
      const t = build([], baseSettings, [row('p', 90, { inboxItems: [answered('2026-11-18T09:00:00Z')] })]);
      const s = await t.svc.runOnce(WED);
      expect(s.applied).toBe(1);
      expect(t.applications.enqueueApply).toHaveBeenCalledWith('p', 'u1');
    });

    it('sends a company one application, however many of its forms were answered', async () => {
      const at = (id: string, companyId: string, over: any = {}) => row(id, 90, { ...over, job: { companyId } });
      const inboxItems = [answered('2026-11-18T09:00:00Z')];
      const parked = [at('p1', 'mongo', { inboxItems }), at('p2', 'mongo', { inboxItems }), at('p3', 'other', { inboxItems })];
      const t = build([at('m1', 'mongo'), at('m2', 'third')], baseSettings, parked);
      await t.svc.runOnce(WED);
      expect(t.applications.enqueueApply.mock.calls.map((c: any[]) => c[0])).toEqual(['p1', 'p3', 'm2']);
    });

    it('does not resume a form while its company has one running or sent', async () => {
      const t = build([], baseSettings, [row('p', 90, { inboxItems: [answered('2026-11-18T09:00:00Z')] })]);
      const list = t.prisma.application.findMany.getMockImplementation();
      t.prisma.application.findMany.mockImplementation(async (a: any) => (a.where.OR?.[0]?.appliedAt?.gt ? [{ job: { companyId: 'c-p' } }] : list(a)));
      await t.svc.runOnce(WED);
      expect(t.applications.enqueueApply).not.toHaveBeenCalled();
      // Nothing is left for the user to do on it.
      expect(t.prisma.application.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'p', status: 'needs_input' }), data: expect.objectContaining({ status: 'matched' }) }));
    });

    it('takes "needs you" off a form it holds back, also when the user approved it once', async () => {
      const yes = { ...answered('2026-11-18T07:00:00Z', 'approval', { approved: true }) };
      const t = build([], baseSettings, [row('p', 90, { inboxItems: [yes, answered('2026-11-18T09:00:00Z')] })]);
      const list = t.prisma.application.findMany.getMockImplementation();
      t.prisma.application.findMany.mockImplementation(async (a: any) => (a.where.OR?.[0]?.appliedAt?.gt ? [{ job: { companyId: 'c-p' } }] : list(a)));
      await t.svc.runOnce(WED);
      expect(t.prisma.application.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'p', status: 'needs_input' }), data: expect.objectContaining({ status: 'matched' }) }));
    });

    it('does not resume while an item is still open, when the answer predates the park, or for a captcha ack', async () => {
      const t = build([], baseSettings, [
        row('open', 90, { inboxItems: [answered('2026-11-18T09:00:00Z'), { kind: 'question', status: 'open', response: null, resolvedAt: null }] }),
        row('old', 90, { inboxItems: [answered('2026-11-18T07:00:00Z')] }),
        row('captcha', 90, { inboxItems: [answered('2026-11-18T09:00:00Z', 'captcha', { acknowledged: true })] }),
        row('rejected', 90, { inboxItems: [answered('2026-11-18T09:00:00Z', 'approval', { approved: false })] }),
      ]);
      await t.svc.runOnce(WED);
      expect(t.applications.enqueueApply).not.toHaveBeenCalled();
    });

    it('resumes an approved awaiting_approval park, but obeys the daily cap and active hours', async () => {
      const parkedRow = row('p', 90, { inboxItems: [answered('2026-11-18T09:00:00Z', 'approval', { approved: true })] });
      const capped = build([], { ...baseSettings, dailyCap: 0 }, [parkedRow]);
      await capped.svc.runOnce(WED);
      expect(capped.applications.enqueueApply).not.toHaveBeenCalled();
      const night = build([], baseSettings, [parkedRow]);
      await night.svc.runOnce(new Date('2026-11-18T23:00:00Z'));
      expect(night.applications.enqueueApply).not.toHaveBeenCalled();
    });

    it('never runs for a paused user (runOnce only reads unpaused settings)', async () => {
      const t = build([], { ...baseSettings, paused: true }, [row('p', 90, { inboxItems: [answered('2026-11-18T09:00:00Z')] })]);
      await t.svc.runOnce(WED);
      expect(t.applications.enqueueApply).not.toHaveBeenCalled();
    });
  });

  it('a Conflict from enqueueApply is not counted and does not abort the tick', async () => {
    const t = build([row('a', 95), row('b', 90)]);
    t.applications.enqueueApply.mockRejectedValueOnce(new ConflictException('in progress'));
    const s = await t.svc.runOnce(WED);
    expect(s.applied).toBe(1);
    expect(t.prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it('marks duplicate-role conflicts as skipped so autopilot stops retrying them every tick', async () => {
    const t = build([row('dup', 95), row('b', 90)]);
    t.applications.enqueueApply.mockRejectedValueOnce(
      new ConflictException('You already applied for this role. The company lists it more than once.'),
    );
    const s = await t.svc.runOnce(WED);
    expect(s.applied).toBe(1);
    expect(t.prisma.application.updateMany).toHaveBeenCalledWith({
      where: { id: 'dup', userId: 'u1', status: 'matched' },
      data: expect.objectContaining({ status: 'skipped', lastError: 'duplicate_role' }),
    });
    expect(t.prisma.applicationTimeline.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ applicationId: 'dup', status: 'SKIPPED', automated: true }),
    });
  });

  it('the cron takes the lock first and does nothing when another instance holds it', async () => {
    const t = build([row('a', 95)]);
    t.ephemeral.acquireLock.mockResolvedValueOnce(false);
    await t.svc.tick();
    expect(t.ephemeral.acquireLock).toHaveBeenCalledWith('cron:autopilot-tick', 240);
    expect(t.prisma.autopilotSettings.findMany).not.toHaveBeenCalled();
  });

  it('startOfLocalDay uses the user timezone', () => {
    expect(startOfLocalDay(new Date('2026-11-18T03:00:00Z'), 'America/Los_Angeles').toISOString()).toBe('2026-11-17T08:00:00.000Z');
    expect(startOfLocalDay(new Date('2026-11-18T12:00:00Z'), 'UTC').toISOString()).toBe('2026-11-18T00:00:00.000Z');
  });
});
