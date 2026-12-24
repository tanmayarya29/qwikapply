import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ExtensionTasksService } from './extension-tasks.service';
import { LINKEDIN_DEFAULT_DAILY_CAP, decideAutoSubmit, minGapSeconds, withPlatformDefaults } from './auto-submit';

// 2026-03-04 is a Wednesday; 15:00 UTC is inside 9-18 UTC.
const NOW = new Date('2026-03-04T15:00:00Z');
const settings = (over: any = {}) => ({
  mode: 'full_auto', paused: false, minMatchScore: 60, autoApplyThreshold: 85, dailyCap: 10,
  perPlatformDailyCap: {}, companyCooldownDays: 0, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5],
  timezone: 'UTC', includeCompanies: [], excludeCompanies: [], includeKeywords: [], excludeKeywords: [], dryRun: false, ...over,
});
const cand = (over: any = {}) => ({ matchScore: 90, matchSource: 'ai', companyName: 'Acme', title: 'Engineer', description: '', platform: 'linkedin', ...over });
const counters = (n = 0, li = n) => ({ appliedToday: n, appliedTodayByPlatform: { linkedin: li } });
const decide = (o: { s?: any; c?: any; k?: any; approved?: boolean; now?: Date; consent?: boolean } = {}) =>
  decideAutoSubmit({ settings: o.s ?? settings(), candidate: o.c ?? cand(), counters: o.k ?? counters(), approved: o.approved ?? false, now: o.now ?? NOW, autoApplyConsented: o.consent ?? true });

describe('decideAutoSubmit', () => {
  it('allows full_auto inside hours under caps', () => expect(decide()).toMatchObject({ allowed: true, code: 'ok' }));
  it('refuses without the device auto-apply opt-in', () => expect(decide({ consent: false })).toMatchObject({ allowed: false, code: 'no_auto_consent' }));
  it('only linkedin', () => expect(decide({ c: cand({ platform: 'workday' }) })).toMatchObject({ allowed: false, code: 'not_supported' }));
  it('paused', () => expect(decide({ s: settings({ paused: true }) })).toMatchObject({ allowed: false, code: 'paused' }));
  it('a score AI did not make needs approval', () => expect(decide({ c: cand({ matchScore: 95, matchSource: 'rules' }) })).toMatchObject({ allowed: false, code: 'needs_approval' }));
  it('below min score is skipped', () => expect(decide({ c: cand({ matchScore: 40 }) })).toMatchObject({ allowed: false, code: 'skip' }));
  it('outside active hours defers with a retry time', () => {
    const r = decide({ now: new Date('2026-03-04T22:00:00Z') });
    expect(r).toMatchObject({ allowed: false, code: 'defer' });
    expect(r.retryAt).toBeInstanceOf(Date);
  });
  it('weekend defers', () => expect(decide({ now: new Date('2026-03-07T12:00:00Z') })).toMatchObject({ allowed: false, code: 'defer' }));
  it('dry run never submits', () => expect(decide({ s: settings({ dryRun: true }) })).toMatchObject({ allowed: false, code: 'dry_run' }));
  it('review mode needs an Inbox approval first', () => {
    const s = settings({ mode: 'review' });
    expect(decide({ s })).toMatchObject({ allowed: false, code: 'needs_approval' });
    expect(decide({ s, approved: true })).toMatchObject({ allowed: true });
  });
  it('auto_threshold below the threshold needs approval, at/above does not', () => {
    const s = settings({ mode: 'auto_threshold', autoApplyThreshold: 85 });
    expect(decide({ s, c: cand({ matchScore: 70 }) })).toMatchObject({ allowed: false, code: 'needs_approval' });
    expect(decide({ s, c: cand({ matchScore: 85 }) })).toMatchObject({ allowed: true });
  });
  it('an approval does not override a dry run or the caps', () => {
    expect(decide({ s: settings({ mode: 'review', dryRun: true }), approved: true })).toMatchObject({ allowed: false, code: 'dry_run' });
    expect(decide({ s: settings({ mode: 'review' }), approved: true, k: counters(10) })).toMatchObject({ allowed: false, code: 'defer' });
  });
  it('total daily cap', () => expect(decide({ k: counters(10, 3) })).toMatchObject({ allowed: false, code: 'defer' }));
  it('linkedin defaults to 15/day, user override wins', () => {
    const s = settings({ dailyCap: 100 });
    expect(withPlatformDefaults(s).perPlatformDailyCap).toEqual({ linkedin: LINKEDIN_DEFAULT_DAILY_CAP });
    expect(decide({ s, k: counters(14, 14) })).toMatchObject({ allowed: true });
    expect(decide({ s, k: counters(15, 15) })).toMatchObject({ allowed: false, code: 'defer' });
    const own = settings({ dailyCap: 100, perPlatformDailyCap: { linkedin: 3 } });
    expect(decide({ s: own, k: counters(3, 3) })).toMatchObject({ allowed: false });
  });
  it('linkedinApplyEnabled=false refuses LinkedIn with a clear code, other platforms unaffected', () => {
    expect(decide({ s: settings({ linkedinApplyEnabled: false }) })).toMatchObject({ allowed: false, code: 'linkedin_disabled' });
    expect(decide({ s: settings({ linkedinApplyEnabled: false }), c: cand({ platform: 'workday' }) })).toMatchObject({ code: 'not_supported' });
    expect(decide({ s: settings({ linkedinApplyEnabled: true }) })).toMatchObject({ allowed: true });
  });
  it('linkedinDailyCap replaces the 15 default; the general dailyCap and a per-platform override still apply', () => {
    const s = settings({ dailyCap: 100, linkedinDailyCap: 5 });
    expect(withPlatformDefaults(s).perPlatformDailyCap).toEqual({ linkedin: 5 });
    expect(decide({ s, k: counters(4, 4) })).toMatchObject({ allowed: true });
    expect(decide({ s, k: counters(5, 5) })).toMatchObject({ allowed: false, code: 'defer' });
    expect(decide({ s: settings({ dailyCap: 3, linkedinDailyCap: 40 }), k: counters(3, 3) })).toMatchObject({ allowed: false });
    expect(decide({ s: settings({ dailyCap: 100, linkedinDailyCap: 0 }) })).toMatchObject({ allowed: false });
    expect(withPlatformDefaults(settings({ linkedinDailyCap: 5, perPlatformDailyCap: { linkedin: 9 } })).perPlatformDailyCap).toEqual({ linkedin: 9 });
  });
  it('no settings -> not allowed', () => expect(decideAutoSubmit({ settings: null, candidate: cand(), counters: counters(), approved: true, now: NOW, autoApplyConsented: true })).toMatchObject({ allowed: false }));
});

describe('minGapSeconds', () => {
  it('defaults to 4-7 minutes and honours env', () => {
    expect(minGapSeconds({} as any)).toEqual({ min: 240, max: 420 });
    expect(minGapSeconds({ EXTENSION_APPLY_GAP_MIN_SECONDS: '600', EXTENSION_APPLY_GAP_MAX_SECONDS: '300' } as any)).toEqual({ min: 600, max: 600 });
  });
});

describe('minGapSeconds from the user setting', () => {
  it('uses the setting plus up to 75% jitter; no value keeps the env/default window', () => {
    expect(minGapSeconds({} as any, 240)).toEqual({ min: 240, max: 420 });
    expect(minGapSeconds({} as any, 600)).toEqual({ min: 600, max: 1050 });
    expect(minGapSeconds({} as any, 120)).toEqual({ min: 120, max: 210 });
    expect(minGapSeconds({} as any, undefined)).toEqual({ min: 240, max: 420 });
  });
});

describe('ExtensionTasksService auto flow', () => {
  let prisma: any;
  let autopilot: any;
  let parking: any;
  let svc: ExtensionTasksService;
  const linkedinApp = (over: any = {}) => ({
    id: 'a1', status: 'needs_input', lastError: 'requires_extension', matchScore: 90, matchSource: 'ai', matchReason: null, submitAttemptedAt: null,
    inboxItems: [],
    job: { title: 'SWE', url: 'https://www.linkedin.com/jobs/view/1', platform: 'linkedin', description: '', companyId: 'c1', company: { name: 'Acme' } },
    ...over,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    prisma = {
      extensionDevice: { findFirst: vi.fn(async () => ({ autoApplyConsentedAt: new Date() })) },
      application: { findMany: vi.fn(async () => []), findFirst: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
      inboxItem: { updateMany: vi.fn(async () => ({ count: 1 })) },
      applicationTimeline: { create: vi.fn(async () => ({})) },
    };
    autopilot = { get: vi.fn(async () => settings()) };
    const abort = (outcome: any) => ({ outcome: { inboxCreated: true, ...outcome } });
    parking = {
      parkQuestions: vi.fn(async () => abort({ kind: 'needs_input', reason: 'question_unanswered' })),
      parkCaptcha: vi.fn(async () => abort({ kind: 'needs_input', reason: 'captcha' })),
      parkInfo: vi.fn(async (_u: string, _a: any, reason: string) => abort({ kind: 'needs_input', reason })),
      ensureItem: vi.fn(async (_u: string, _a: any, o: any) => ({ ...o, inboxCreated: true })),
    };
    svc = new ExtensionTasksService(prisma, { notify: vi.fn() } as any, autopilot, parking);
  });

  it('listTasks reports per-task auto-submit and the day counters (linkedin default cap 15)', async () => {
    prisma.application.findMany
      .mockResolvedValueOnce([linkedinApp()]) // tasks
      .mockResolvedValueOnce([{ job: { platform: 'linkedin' } }, { job: { platform: 'linkedin' } }]) // counters
      .mockResolvedValueOnce([]); // last applied
    const r = await svc.listTasks('u1', 'd1');
    expect(r.tasks[0].autoSubmit).toMatchObject({ allowed: true, code: 'ok' });
    expect(r.auto).toMatchObject({ autoApplyConsented: true, appliedToday: 2, appliedTodayTotal: 2, dailyCap: 10, linkedinCap: 15, paused: false });
    expect(r.auto.minGapSeconds.min).toBeGreaterThan(0);
  });

  it('listTasks: user controls drive the auto block (gap, cap, tabs) and linkedin disabled blocks auto-submit but still lists the task', async () => {
    autopilot.get.mockResolvedValue(settings({ linkedinMinGapSeconds: 600, linkedinDailyCap: 7, extensionTabs: 2, linkedinApplyEnabled: false }));
    prisma.application.findMany.mockResolvedValueOnce([linkedinApp()]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const r = await svc.listTasks('u1', 'd1');
    expect(r.tasks).toHaveLength(1);
    expect(r.tasks[0].autoSubmit).toMatchObject({ allowed: false, code: 'linkedin_disabled' });
    expect(r.auto).toMatchObject({ minGapSeconds: { min: 600, max: 1050 }, linkedinCap: 7, extensionTabs: 2, linkedinApplyEnabled: false });
  });
  it('listTasks: a user with no control values keeps today\'s behaviour (gap 240-420, cap 15, one tab)', async () => {
    prisma.application.findMany.mockResolvedValueOnce([linkedinApp()]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const r = await svc.listTasks('u1', 'd1');
    expect(r.auto).toMatchObject({ minGapSeconds: { min: 240, max: 420 }, linkedinCap: 15, extensionTabs: 1, linkedinApplyEnabled: true });
  });

  it('listTasks: sends the eligibility limits so the browser can skip jobs the page says are not open to the user', async () => {
    prisma.jobPreference = { findUnique: vi.fn(async () => ({ maxYearsRequired: 1, graduationYears: [2025, 2026] })) };
    prisma.application.findMany.mockResolvedValueOnce([linkedinApp()]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await svc.listTasks('u1', 'd1')).auto.eligibility).toEqual({ maxYearsRequired: 1, graduationYears: [2025, 2026] });
    prisma.jobPreference.findUnique.mockResolvedValue(null);
    prisma.application.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await svc.listTasks('u1', 'd1')).auto.eligibility).toEqual({ maxYearsRequired: null, graduationYears: [] });
  });

  it('listTasks: review mode is not auto-submittable until approved in the Inbox', async () => {
    autopilot.get.mockResolvedValue(settings({ mode: 'review' }));
    const rows = (approved: boolean) => [linkedinApp({ inboxItems: approved ? [{ status: 'answered', response: { approved: true } }] : [{ status: 'open', response: null }] })];
    prisma.application.findMany.mockResolvedValueOnce(rows(false)).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await svc.listTasks('u1', 'd1')).tasks[0].autoSubmit).toMatchObject({ allowed: false, code: 'needs_approval' });
    prisma.application.findMany.mockResolvedValueOnce(rows(true)).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await svc.listTasks('u1', 'd1')).tasks[0].autoSubmit.allowed).toBe(true);
  });

  it('listTasks without the device opt-in: nothing is auto-submittable and the state is reported', async () => {
    prisma.extensionDevice.findFirst.mockResolvedValue({ autoApplyConsentedAt: null });
    prisma.application.findMany.mockResolvedValueOnce([linkedinApp()]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const r = await svc.listTasks('u1', 'd1');
    expect(r.auto.autoApplyConsented).toBe(false);
    expect(r.tasks[0].autoSubmit).toMatchObject({ allowed: false, code: 'no_auto_consent' });
  });

  describe('submit-attempt marker', () => {
    it('is refused (403) when the device has not opted in to auto-apply', async () => {
      prisma.extensionDevice.findFirst.mockResolvedValue({ autoApplyConsentedAt: null });
      prisma.application.findFirst.mockResolvedValue(linkedinApp());
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.application.updateMany).not.toHaveBeenCalled();
    });

    it('sets submitAttemptedAt atomically, only when unset', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp());
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).resolves.toEqual({ ok: true });
      const call = prisma.application.updateMany.mock.calls[0][0];
      expect(call.where).toMatchObject({ id: 'a1', userId: 'u1', submitAttemptedAt: null });
      expect(call.data.submitAttemptedAt).toBeInstanceOf(Date);
    });

    it('a second call is refused (already set)', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp({ submitAttemptedAt: new Date() }));
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.application.updateMany).not.toHaveBeenCalled();
    });

    it('loses a race: the guarded write matched nothing', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp());
      prisma.application.updateMany.mockResolvedValue({ count: 0 });
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('is refused when the policy forbids it (paused, dry run, review without approval, cap reached)', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp());
      for (const s of [settings({ paused: true }), settings({ dryRun: true }), settings({ mode: 'review' })]) {
        autopilot.get.mockResolvedValue(s);
        await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ForbiddenException);
      }
      autopilot.get.mockResolvedValue(settings({ dailyCap: 1 }));
      prisma.application.findMany.mockResolvedValueOnce([{ job: { platform: 'linkedin' } }]);
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.application.updateMany).not.toHaveBeenCalled();
    });

    it('is refused for an application that is not waiting for the browser', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp({ status: 'submitted' }));
      await expect(svc.markSubmitAttempt('u1', 'a1', 'd1')).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('results', () => {
    beforeEach(() => prisma.application.findFirst.mockResolvedValue(linkedinApp()));
    const written = () => prisma.application.updateMany.mock.calls[0][0];

    it('needs_input with questions parks an Inbox question item and writes one needs_input outcome', async () => {
      const q = [{ key: 'years', label: 'Years of Rust?', fieldType: 'number', required: true }];
      await svc.reportResult('u1', 'a1', 'needs_input', undefined, { reason: 'question_unanswered', questions: q as any });
      expect(parking.parkQuestions).toHaveBeenCalledWith('u1', expect.anything(), q);
      expect(written().where).toMatchObject({ id: 'a1', userId: 'u1', status: { notIn: expect.arrayContaining(['submitted']) } });
      expect(written().data).toMatchObject({ status: 'needs_input', lastError: 'question_unanswered' });
      expect(prisma.inboxItem.updateMany.mock.calls[0][0].where).toMatchObject({ kind: 'login', status: 'open' });
    });

    it('captcha and login walls are parked, never solved', async () => {
      await svc.reportResult('u1', 'a1', 'needs_input', undefined, { reason: 'captcha' });
      expect(parking.parkCaptcha).toHaveBeenCalled();
      await svc.reportResult('u1', 'a1', 'needs_input', undefined, { reason: 'login_wall' });
      expect(parking.parkInfo).toHaveBeenCalledWith('u1', expect.anything(), 'login_wall', expect.anything());
    });

    it('external parks an info item with the URL', async () => {
      await svc.reportResult('u1', 'a1', 'external', undefined, { externalUrl: 'https://boards.example.com/apply/1' });
      expect(parking.parkInfo).toHaveBeenCalledWith('u1', expect.anything(), 'external_apply', expect.objectContaining({ payload: { externalUrl: 'https://boards.example.com/apply/1' } }));
      expect(written().data).toMatchObject({ status: 'needs_input', lastError: 'external_apply' });
    });

    it('failed before a submit attempt is a plain failure', async () => {
      await svc.reportResult('u1', 'a1', 'failed', undefined, { reason: 'no_next_button' });
      expect(written().data).toMatchObject({ status: 'failed', lastError: 'no_next_button' });
    });

    it('failed AFTER a recorded submit attempt becomes submit_unconfirmed (never a retryable failure)', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp({ submitAttemptedAt: new Date() }));
      await svc.reportResult('u1', 'a1', 'failed', undefined, { reason: 'no_confirmation' });
      expect(parking.ensureItem).toHaveBeenCalled();
      expect(written().data).toMatchObject({ status: 'needs_input', lastError: 'submit_unconfirmed' });
      expect(written().data).not.toHaveProperty('submitAttemptedAt');
    });

    it('skipped marks the application skipped / not_eligible with a plain-English note and no Inbox item', async () => {
      const r = await svc.reportResult('u1', 'a1', 'skipped', undefined, { reason: 'asks for 3+ years of experience (you set a limit of 1)' });
      expect(r).toMatchObject({ ok: true, status: 'skipped', reason: 'not_eligible' });
      expect(written().where).toMatchObject({ id: 'a1', userId: 'u1', status: { in: expect.arrayContaining(['needs_input', 'matched', 'queued']) } });
      expect(written().data).toMatchObject({ status: 'skipped', stateMachineState: 'skipped', lastError: 'not_eligible' });
      expect(prisma.applicationTimeline.create.mock.calls[0][0].data).toMatchObject({
        status: 'SKIPPED', details: 'Skipped: asks for 3+ years of experience (you set a limit of 1)',
      });
      expect(parking.parkQuestions).not.toHaveBeenCalled();
      expect(parking.parkInfo).not.toHaveBeenCalled();
      expect(parking.ensureItem).not.toHaveBeenCalled();
    });

    it('skipped never touches a submitted application or one that already moved on', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp({ status: 'submitted' }));
      expect(await svc.reportResult('u1', 'a1', 'skipped', undefined, { reason: 'x' })).toMatchObject({ alreadySubmitted: true });
      expect(prisma.application.updateMany).not.toHaveBeenCalled();
      prisma.application.findFirst.mockResolvedValue(linkedinApp());
      prisma.application.updateMany.mockResolvedValueOnce({ count: 0 });
      expect(await svc.reportResult('u1', 'a1', 'skipped', undefined, { reason: 'x' })).toMatchObject({ ignored: true });
    });

    it('does not touch a row that is already submitted', async () => {
      prisma.application.findFirst.mockResolvedValue(linkedinApp({ status: 'submitted' }));
      const r = await svc.reportResult('u1', 'a1', 'needs_input', undefined, { reason: 'captcha' });
      expect(r).toMatchObject({ alreadySubmitted: true });
      expect(prisma.application.updateMany).not.toHaveBeenCalled();
    });

    it('submitted counts toward the autopilot counters (appliedAt set)', async () => {
      prisma.application.updateMany.mockResolvedValue({ count: 1 });
      prisma.application.findFirst.mockResolvedValue({ id: 'a1', status: 'needs_input', job: { title: 'SWE', company: { name: 'Acme' } }, submitAttemptedAt: new Date() });
      await svc.reportResult('u1', 'a1', 'submitted');
      expect(written().data.appliedAt).toBeInstanceOf(Date);
      expect(written().data).toMatchObject({ status: 'submitted' });
    });
  });
});
