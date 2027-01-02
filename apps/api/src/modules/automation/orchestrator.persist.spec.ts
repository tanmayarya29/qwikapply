import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrchestratorService } from './orchestrator.service';
import { RunAbort } from './run-outcome';

const confirmation = {
  pageType: 'confirmation', scenario: 'done', fields: [], buttons: [], errors: [],
  captchaDetected: false, loginRequired: false, recommendedAction: 'none',
  submitButton: null, nextButton: null,
};
const formWithSubmit = { ...confirmation, pageType: 'form', scenario: 'form', submitButton: '#go' };

function build(opts: { analysis?: any; clickSubmit?: any; timelineFail?: string; app?: any; ats?: (input: any) => Promise<any>; gate?: any; rate?: any; row?: any; clickApply?: any; tailorResume?: boolean; currentResume?: any; onlyYou?: string[]; ask?: any[]; waiting?: number; waits?: number; tailorError?: Error } = {}) {
  const writes: any[] = [];
  const prisma: any = {
    application: {
      updateMany: vi.fn(async (a: any) => { writes.push(a); return { count: 1 }; }),
      findUnique: vi.fn(async () => ({
        id: 'a1', userId: 'u1', jobId: 'j1', resumeId: null, stateMachineState: 'idle', lastError: null,
        job: { platform: 'greenhouse', url: 'https://x/y', title: 'Eng', description: 'd', externalId: null, company: { name: 'Co' }, ...(opts.app?.job ?? {}) },
        retryCount: 0, matchScore: 90, matchReason: null,
        ...(opts.app ? { retryCount: opts.app.retryCount ?? 0 } : {}),
        ...(opts.row ?? {}),
      })),
      update: vi.fn(async () => ({})),
    },
    applicationTimeline: {
      count: vi.fn(async () => opts.waits ?? 0),
      create: vi.fn(async ({ data }: any) => {
        if (opts.timelineFail && data.status === opts.timelineFail) throw new Error('timeline down');
        return {};
      }),
    },
    automationLog: { create: vi.fn(async () => { throw new Error('log down'); }) },
    autopilotSettings: {
      findUnique: vi.fn(async () => (opts.tailorResume === undefined ? null : { tailorResume: opts.tailorResume })),
    },
    resume: { findUnique: vi.fn(async () => opts.currentResume ?? null) },
    inboxItem: { count: vi.fn(async (a: any) => (a.where.status === 'open' ? opts.waiting ?? 0 : 0)) },
  };
  const page: any = {
    goto: vi.fn(), url: () => 'https://x/y', close: vi.fn(), isClosed: () => false, on: vi.fn(),
    content: vi.fn(async () => ''), waitForLoadState: vi.fn(async () => {}),
    screenshot: vi.fn(async () => Buffer.from('')), context: () => ({ waitForEvent: vi.fn(async () => null) }),
  };
  const browser: any = { getPage: vi.fn(async () => page), pause: vi.fn(), saveSession: vi.fn(async () => {}) };
  const rateLimiter: any = {
    checkRate: vi.fn(async () => opts.rate ?? ({ allowed: true, suggestedDelayMs: 0 })),
    recordAction: vi.fn(async () => { throw new Error('rl down'); }),
    adaptiveFeedback: vi.fn(async () => { throw new Error('rl down'); }),
  };
  const pageAnalyzer: any = { analyzePage: vi.fn(async () => opts.analysis ?? confirmation) };
  const formFiller: any = {
    clickSubmit: opts.clickSubmit ?? vi.fn(),
    fillPage: vi.fn(),
  };
  const resumeTailor: any = { tailorForJob: vi.fn(async () => { throw opts.tailorError ?? new Error('skip'); }) };
  const knowledge: any = {
    getBestStrategy: vi.fn(async () => null), getReplayFlow: vi.fn(async () => null),
    recordSuccess: vi.fn(async () => { throw new Error('k down'); }), recordFailure: vi.fn(async () => {}),
  };
  const parking: any = {
    parkCaptcha: vi.fn(async () => new RunAbort({ kind: 'needs_input', reason: 'captcha', inboxCreated: true })),
    parkRequiresExtension: vi.fn(async () => new RunAbort({ kind: 'needs_input', reason: 'requires_extension', inboxCreated: true })),
    parkForUserOnly: vi.fn(async () => new RunAbort({ kind: 'needs_input', reason: 'requires_extension', inboxCreated: true })),
    parkQuestions: vi.fn(async () => new RunAbort({ kind: 'needs_input', reason: 'question_unanswered', inboxCreated: true })),
    ensureItem: vi.fn(async (_u: string, _a: any, o: any) => ({ ...o, inboxCreated: true })),
  };
  const gate: any = opts.gate ?? { assertMaySubmit: vi.fn(async () => {}) };
  const atsRunner: any = {
    resolveTarget: vi.fn(() => (opts.ats ? { adapter: { id: 'greenhouse' }, ref: { ats: 'greenhouse', boardToken: 'b', jobId: '1' } } : null)),
    run: vi.fn(async (input: any) => opts.ats!(input)),
    onlyYouQuestions: vi.fn(async () => ({ onPage: opts.onlyYou ?? [], ask: opts.ask ?? [] })),
  };
  const notifications: any = { notify: vi.fn(async () => {}) };
  const pattern: any = { recordPattern: vi.fn(async () => { throw new Error('p down'); }) };
  const events: any = { sendToUser: vi.fn() };
  const svc = new OrchestratorService(
    prisma, browser, rateLimiter, pageAnalyzer, formFiller, resumeTailor, events,
    knowledge, {} as any, pattern, {} as any, atsRunner, parking, gate, notifications,
  );
  const terminal = () => writes.map((w) => w.data).filter((d) => d.stateMachineState !== undefined);
  return { svc, prisma, pageAnalyzer, parking, gate, atsRunner, notifications, terminal, writes, rateLimiter, knowledge, resumeTailor };
}

describe('orchestrator reads the form before spending anything on it', () => {
  const ats = async () => ({ kind: 'submitted' });
  const spent = (t: ReturnType<typeof build>) => t.resumeTailor.tailorForJob.mock.calls.length + t.atsRunner.run.mock.calls.length + t.rateLimiter.checkRate.mock.calls.length;

  it('hands a form with only-you questions to the user, with no AI and no run', async () => {
    const t = build({ ats, onlyYou: ['Visa?'] });
    const r = await t.svc.applyToJob('a1');
    expect(r.status).toBe('needs_human');
    expect(t.parking.parkForUserOnly).toHaveBeenCalledWith('u1', expect.anything(), ['Visa?']);
    expect(spent(t)).toBe(0);
  });

  it('leaves the job in the matches when enough are waiting already', async () => {
    const t = build({ ats, onlyYou: ['Visa?'], waiting: 42 });
    const r = await t.svc.applyToJob('a1');
    expect(r.status).toBe('skipped');
    expect(t.parking.parkForUserOnly).not.toHaveBeenCalled();
    expect(t.terminal().at(-1)).toMatchObject({ status: 'matched', stateMachineState: 'idle', needsYouCheckedAt: expect.any(Date) });
    expect(spent(t)).toBe(0);
  });

  it('runs a form it can finish, and any the user started', async () => {
    const free = build({ ats });
    await free.svc.applyToJob('a1');
    expect(free.atsRunner.run).toHaveBeenCalled();
    const asked = build({ ats, onlyYou: ['Visa?'] });
    await asked.svc.applyToJob('a1', { userInitiated: true });
    expect(asked.atsRunner.onlyYouQuestions).not.toHaveBeenCalled();
    expect(asked.atsRunner.run).toHaveBeenCalled();
  });
});

describe('orchestrator persist-first', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps the row submitted when every post-submit side effect throws', async () => {
    const t = build();
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('success');
    const terminal = t.terminal();
    expect(terminal).toHaveLength(1);
    expect(terminal[0]).toMatchObject({ status: 'submitted', stateMachineState: 'submitted', lastError: null });
    expect(terminal[0].appliedAt).toBeInstanceOf(Date);
    // all the failing side effects were still attempted
    expect(t.prisma.automationLog.create).toHaveBeenCalled();
    expect(t.knowledge.recordSuccess).toHaveBeenCalled();
    expect(t.rateLimiter.recordAction).toHaveBeenCalled();
  });

  it('persists before any bookkeeping runs', async () => {
    const t = build();
    await t.svc.applyToJob('a1');
    const persistOrder = t.prisma.application.updateMany.mock.invocationCallOrder.at(-1)!;
    expect(persistOrder).toBeLessThan(t.prisma.automationLog.create.mock.invocationCallOrder[0]);
    expect(persistOrder).toBeLessThan(t.rateLimiter.recordAction.mock.invocationCallOrder[0]);
    expect(persistOrder).toBeLessThan(t.knowledge.recordSuccess.mock.invocationCallOrder[0]);
  });

  it('a failed/needs_input write is guarded so it can never downgrade a submitted row', async () => {
    const t = build({ analysis: { ...confirmation, pageType: 'error' } });
    await t.svc.applyToJob('a1');
    const persist = t.writes.find((w) => w.data.stateMachineState === 'failed');
    expect(persist.where.status.notIn).toContain('submitted');
  });

  it('breaks out as submitted when a side effect after step(submit) throws in the iteration', async () => {
    const t = build({ timelineFail: 'SUBMITTED' });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('success');
    expect(t.terminal()[0]).toMatchObject({ status: 'submitted' });
    expect(t.pageAnalyzer.analyzePage).toHaveBeenCalledTimes(1); // did not loop again
  });

  it('parks as needs_input (no looping) when an iteration throws while in a wait state', async () => {
    const t = build({ analysis: { ...confirmation, pageType: 'form', captchaDetected: true } });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('needs_human');
    expect(t.pageAnalyzer.analyzePage).toHaveBeenCalledTimes(1);
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'captcha' });
  });

  it('records the submit attempt before the click and persists needs_input/submit_unconfirmed, never failed', async () => {
    const order: string[] = [];
    const clickSubmit = vi.fn(async (_p: any, _a: any, hooks: any) => {
      await hooks.beforeSubmit();
      order.push('click');
      return 'submitted';
    });
    const t = build({ analysis: formWithSubmit, clickSubmit });
    t.prisma.application.update.mockImplementation(async (a: any) => {
      if (a.data.submitAttemptedAt) order.push('mark');
      return {};
    });
    const run = await t.svc.applyToJob('a1');
    expect(order).toEqual(['mark', 'click']); // marked first, clicked exactly once
    expect(run.status).toBe('needs_human');
    const terminal = t.terminal();
    expect(terminal).toHaveLength(1);
    expect(terminal[0]).toMatchObject({ status: 'needs_input', lastError: 'submit_unconfirmed' });
  });

  it('claim excludes rows with submitAttemptedAt unless force is passed', async () => {
    const a = build();
    await a.svc.applyToJob('a1');
    expect(a.writes[0].where.submitAttemptedAt).toBeNull();
    const b = build();
    await b.svc.applyToJob('a1', { force: true });
    expect('submitAttemptedAt' in b.writes[0].where).toBe(false);
    expect(b.writes[0].data.submitAttemptedAt).toBeNull();
  });
});

describe('orchestrator: ServerRunner path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('routes a known ATS to the runner (no page loop) and persists submitted', async () => {
    const t = build({ ats: async () => ({ kind: 'submitted' }) });
    const run = await t.svc.applyToJob('a1', { userInitiated: true });
    expect(run.status).toBe('success');
    expect(t.resumeTailor.tailorForJob).toHaveBeenCalledTimes(1); // tailoring is on by default; failure falls back to the master
    expect(t.atsRunner.run.mock.calls[0][0].userInitiated).toBe(true);
    expect(t.pageAnalyzer.analyzePage).not.toHaveBeenCalled();
    expect(t.terminal()[0]).toMatchObject({ status: 'submitted', stateMachineState: 'submitted', lastError: null });
  });

  it('waits for AI to be back instead of sending the original resume, for about a day at most', async () => {
    const { LlmError } = await import('../llm/llm.types');
    const ats = async () => ({ kind: 'submitted' });
    const t = build({ ats, tailorError: new LlmError('rate_limit', 'All are cooling down', 20_000) });
    const before = Date.now();
    await t.svc.applyToJob('a1');
    expect(t.atsRunner.run).not.toHaveBeenCalled();
    expect(t.terminal()[0]).toMatchObject({ status: 'failed', lastError: 'rate_limited' });
    expect(t.terminal()[0].nextRetryAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60_000);

    const longEnough = build({ ats, waits: 6, tailorError: new LlmError('server', 'overloaded') });
    await longEnough.svc.applyToJob('a1');
    expect(longEnough.atsRunner.run).toHaveBeenCalled();
    const forGood = build({ ats, tailorError: new LlmError('refusal', 'no') });
    await forGood.svc.applyToJob('a1');
    expect(forGood.atsRunner.run).toHaveBeenCalled();
  });

  it('skips tailoring when the user turned it off, or a version for this job already exists', async () => {
    const off = build({ ats: async () => ({ kind: 'submitted' }), tailorResume: false });
    await off.svc.applyToJob('a1', { userInitiated: true });
    expect(off.resumeTailor.tailorForJob).not.toHaveBeenCalled();

    const reused = build({
      ats: async () => ({ kind: 'submitted' }),
      tailorResume: true,
      row: { resumeId: 'r-tailored' },
      currentResume: { targetJobId: 'j1' },
    });
    await reused.svc.applyToJob('a1', { userInitiated: true });
    expect(reused.resumeTailor.tailorForJob).not.toHaveBeenCalled();
  });

  it('submit_rejected clears submitAttemptedAt in the same write that parks the run (not converted to submit_unconfirmed)', async () => {
    const t = build({
      ats: async (input) => {
        await input.markSubmitAttempt();
        throw new RunAbort({ kind: 'needs_input', reason: 'submit_rejected', submitNotSent: true, inboxCreated: true });
      },
    });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('needs_human');
    const terminal = t.terminal();
    expect(terminal).toHaveLength(1);
    expect(terminal[0]).toMatchObject({ status: 'needs_input', lastError: 'submit_rejected', submitAttemptedAt: null });
    expect(t.parking.ensureItem).toHaveBeenCalled();
  });

  it('submit_unconfirmed keeps the attempt marker (no clearing) and parks', async () => {
    const t = build({
      ats: async (input) => {
        await input.markSubmitAttempt();
        throw new RunAbort({ kind: 'needs_input', reason: 'submit_unconfirmed', inboxCreated: true });
      },
    });
    await t.svc.applyToJob('a1');
    const terminal = t.terminal()[0];
    expect(terminal).toMatchObject({ status: 'needs_input', lastError: 'submit_unconfirmed' });
    expect('submitAttemptedAt' in terminal).toBe(false);
  });

  it('a plain error after the attempt was recorded still becomes submit_unconfirmed, never failed', async () => {
    const t = build({
      ats: async (input) => {
        await input.markSubmitAttempt();
        throw new Error('browser crashed');
      },
    });
    await t.svc.applyToJob('a1');
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'submit_unconfirmed' });
  });

  it('an LLM rate limit reschedules (failed/rate_limited with nextRetryAt), it does not ask the user', async () => {
    const { LlmError } = await import('../llm/llm.types');
    const t = build({ ats: async () => { throw new LlmError('rate_limit', 'busy', 120_000); } });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('error');
    expect(t.terminal()[0]).toMatchObject({ status: 'failed', lastError: 'rate_limited' });
    expect(t.terminal()[0].nextRetryAt).toBeInstanceOf(Date);
  });
});

describe('orchestrator: notifications', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submitted -> one "applied" notification', async () => {
    const t = build({ ats: async () => ({ kind: 'submitted' }) });
    await t.svc.applyToJob('a1');
    expect(t.notifications.notify).toHaveBeenCalledTimes(1);
    expect(t.notifications.notify).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'applied', title: 'Applied: Eng at Co' }));
  });

  it('needs_input is NOT notified by the orchestrator (creating the Inbox item already did)', async () => {
    const t = build({ ats: async () => { throw new RunAbort({ kind: 'needs_input', reason: 'question_unanswered', inboxCreated: true }); } });
    await t.svc.applyToJob('a1');
    expect(t.notifications.notify).not.toHaveBeenCalled();
  });

  it('failed notifies only once retries are exhausted, with a plain reason; rate_limited never', async () => {
    const fail = async () => { throw new RunAbort({ kind: 'failed', reason: 'site_error_page' }); };
    const exhausted = build({ ats: fail, app: { retryCount: 3 } });
    await exhausted.svc.applyToJob('a1');
    expect(exhausted.notifications.notify).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'failed', body: expect.stringContaining('error page') }));

    const early = build({ ats: fail, app: { retryCount: 1 } });
    await early.svc.applyToJob('a1');
    expect(early.notifications.notify).not.toHaveBeenCalled();

    const limited = build({ ats: async () => { throw new RunAbort({ kind: 'failed', reason: 'rate_limited' }); }, app: { retryCount: 5 } });
    await limited.svc.applyToJob('a1');
    expect(limited.notifications.notify).not.toHaveBeenCalled();
  });

  it('a needs_input with no Inbox item yet gets one from the safety net before it is persisted', async () => {
    const t = build({ ats: async () => { throw new RunAbort({ kind: 'needs_input', reason: 'timeout' }); } });
    await t.svc.applyToJob('a1');
    expect(t.parking.ensureItem).toHaveBeenCalledTimes(1);
    const ensureOrder = t.parking.ensureItem.mock.invocationCallOrder[0];
    const persistOrder = t.prisma.application.updateMany.mock.invocationCallOrder.at(-1)!;
    expect(ensureOrder).toBeLessThan(persistOrder);
  });
});

describe('orchestrator: login-required platforms and the generic-path gate', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['linkedin', 'workday', 'indeed'])('%s parks immediately as requires_extension (no browser, no LLM)', async (platform) => {
    const t = build({ app: { job: { platform } } });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('needs_human');
    expect(t.parking.parkRequiresExtension).toHaveBeenCalledTimes(1);
    expect(t.pageAnalyzer.analyzePage).not.toHaveBeenCalled();
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'requires_extension' });
  });

  it('a login wall found by the page analyzer parks as requires_extension', async () => {
    const t = build({ analysis: { ...confirmation, pageType: 'login', loginRequired: true } });
    await t.svc.applyToJob('a1');
    expect(t.parking.parkRequiresExtension).toHaveBeenCalled();
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'requires_extension' });
  });

  it('the generic page loop runs the dry-run/approval gate BEFORE recording the attempt and clicking', async () => {
    const order: string[] = [];
    const gate = {
      assertMaySubmit: vi.fn(async () => {
        order.push('gate');
        throw new RunAbort({ kind: 'needs_input', reason: 'awaiting_approval', inboxCreated: true });
      }),
    };
    const clickSubmit = vi.fn(async (_p: any, _a: any, hooks: any) => {
      await hooks.beforeSubmit();
      order.push('click');
      return 'submitted';
    });
    const t = build({ analysis: formWithSubmit, clickSubmit, gate });
    t.prisma.application.update.mockImplementation(async (a: any) => {
      if (a.data.submitAttemptedAt) order.push('mark');
      return {};
    });
    const run = await t.svc.applyToJob('a1', { userInitiated: false });
    expect(run.error).toBeUndefined();
    expect(order).toEqual(['gate']); // never marked, never clicked
    expect(run.status).toBe('needs_human');
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'awaiting_approval' });
    expect((gate.assertMaySubmit as any).mock.calls[0][1]).toEqual({ site: 'https://x/y', userInitiated: false });
  });
});


describe('orchestrator: rate limits never strand a parked run (finding 1)', () => {
  beforeEach(() => vi.clearAllMocks());
  const parkedRow = { stateMachineState: 'needs_input', status: 'needs_input', lastError: 'question_unanswered' };

  it('a platform rate limit on a run claimed from needs_input persists failed/rate_limited with nextRetryAt', async () => {
    const next = new Date(Date.now() + 3_600_000);
    const t = build({ row: parkedRow, rate: { allowed: false, nextAllowedAt: next, suggestedDelayMs: 0 } });
    const run = await t.svc.applyToJob('a1');
    expect(run.status).toBe('rate_limited');
    expect(t.terminal()).toHaveLength(1);
    expect(t.terminal()[0]).toMatchObject({ status: 'failed', stateMachineState: 'failed', lastError: 'rate_limited', nextRetryAt: next });
    expect(t.parking.ensureItem).not.toHaveBeenCalled();
  });

  it('an LLM rate limit on a run claimed from needs_input persists failed/rate_limited, not a re-park', async () => {
    const { LlmError } = await import('../llm/llm.types');
    const t = build({ row: parkedRow, ats: async () => { throw new LlmError('rate_limit', 'busy', 120_000); } });
    await t.svc.applyToJob('a1');
    expect(t.terminal()[0]).toMatchObject({ status: 'failed', lastError: 'rate_limited' });
    expect(t.terminal()[0].nextRetryAt).toBeInstanceOf(Date);
    expect(t.parking.ensureItem).not.toHaveBeenCalled();
  });
});

describe('orchestrator: claim statuses (finding 8)', () => {
  beforeEach(() => vi.clearAllMocks());
  it('skipped is not a runnable claim status (enqueueApply moves it to queued first)', async () => {
    const { RUNNABLE_STATUSES } = await import('./orchestrator.service');
    expect(RUNNABLE_STATUSES).not.toContain('skipped');
    expect(RUNNABLE_STATUSES).toContain('queued');
    const t = build();
    await t.svc.applyToJob('a1');
    expect(t.writes[0].where.status.in).not.toContain('skipped');
  });
});

describe('orchestrator: generic page loop approval gate (finding 4)', () => {
  beforeEach(() => vi.clearAllMocks());
  const park = (reason: string) => async () => { throw new RunAbort({ kind: 'needs_input', reason, inboxCreated: true }); };

  it('refuses the generic path up front (awaiting_approval) even when the page has no submit button', async () => {
    const gate = { assertMaySubmit: vi.fn(park('awaiting_approval')) };
    const t = build({ analysis: { ...confirmation, pageType: 'form', scenario: 'form' }, gate });
    const run = await t.svc.applyToJob('a1', { userInitiated: false });
    expect(run.status).toBe('needs_human');
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'awaiting_approval' });
    expect(t.pageAnalyzer.analyzePage).not.toHaveBeenCalled(); // before any browsing
  });

  it('parks dry_run up front on the generic path', async () => {
    const gate = { assertMaySubmit: vi.fn(park('dry_run')) };
    const t = build({ gate });
    await t.svc.applyToJob('a1', { userInitiated: true });
    expect(t.terminal()[0]).toMatchObject({ status: 'needs_input', lastError: 'dry_run' });
    expect(t.pageAnalyzer.analyzePage).not.toHaveBeenCalled();
  });

  it('user-initiated / approved runs (gate passes) proceed through the loop', async () => {
    const t = build();
    const run = await t.svc.applyToJob('a1', { userInitiated: true });
    expect(run.status).toBe('success');
    expect(t.gate.assertMaySubmit).toHaveBeenCalledWith(expect.anything(), { site: 'https://x/y', userInitiated: true });
  });

  it('a click_element whose target reads like a final submit is gated and marked even without analysis.submitButton', async () => {
    const analysis = { ...confirmation, pageType: 'form', scenario: 'form', recommendedAction: 'click_element', actionText: 'Submit application', actionSelector: null };
    const gate = { assertMaySubmit: vi.fn(async () => {}) };
    const t = build({ analysis, gate });
    // the first analysis is the click_element page; subsequent analyses are confirmation pages
    t.pageAnalyzer.analyzePage.mockResolvedValueOnce(analysis).mockResolvedValue(confirmation);
    (t.svc as any).clickWithRealtimeDecision = vi.fn(async () => true);
    await t.svc.applyToJob('a1', { userInitiated: false });
    expect(gate.assertMaySubmit).toHaveBeenCalledTimes(2); // up-front gate + the click's gated marker
    expect(t.prisma.application.update.mock.calls.some((c: any[]) => c[0].data.submitAttemptedAt)).toBe(true);
  });
});
