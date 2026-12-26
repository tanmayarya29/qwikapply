import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AtsRunnerService, AtsRunInput } from './ats-runner.service';
import { ParkingService } from './parking.service';
import { SubmitGateService } from './submit-gate.service';
import { RunAbort, RunOutcome } from './run-outcome';
import { LlmError } from '../llm/llm.types';
import type { ApplyField, AtsAdapter } from '../ats/ats.types';

const F = (over: Partial<ApplyField> & { key: string }): ApplyField => ({
  label: over.key,
  fieldType: 'text',
  required: true,
  ...over,
});

const FIELDS: ApplyField[] = [
  F({ key: 'first_name', label: 'First Name' }),
  F({ key: 'email', label: 'Email', fieldType: 'email' }),
  F({ key: 'resume', label: 'Resume/CV', fieldType: 'file' }),
  F({ key: 'linkedin', label: 'LinkedIn Profile', required: false }),
];

const RESUME_TEXT = 'Built a payments platform in Rust at Acme Corp for four years.';

interface Setup {
  fields?: ApplyField[];
  settings?: any;
  approvedItem?: boolean;
  userInitiated?: boolean;
  matchScore?: number | null;
  matchSource?: string;
  qa?: { question: string; answer: string }[];
  adapter?: Partial<AtsAdapter>;
  llm?: any;
  fileKey?: string | null;
  /** The resume the application points at (findFirst), e.g. a tailored version. */
  appResume?: any;
  applicationResumeId?: string | null;
  contentJson?: string;
  resumeText?: string;
  locations?: string | null;
  /** Earlier info-item parks for the application (reason + createdAt) and the approval's resolvedAt. */
  parks?: { payload: { reason: string }; createdAt: Date }[];
  approvalResolvedAt?: Date;
  gmail?: any;
  codes?: any;
  humanCheck?: any;
  personal?: any;
  page?: { captchaAtLoad?: boolean; captchaAfterClick?: boolean; login?: boolean };
}

function build(o: Setup = {}) {
  const order: string[] = [];
  const state = { clicked: false, captchaAtLoad: !!o.page?.captchaAtLoad, login: !!o.page?.login };
  const page: any = {
    waitForLoadState: vi.fn(async () => {}),
    goto: vi.fn(async () => {
      order.push('goto');
    }),
    isClosed: vi.fn(() => false),
    screenshot: vi.fn(async () => Buffer.from('png-bytes')),
    evaluate: vi.fn(async (fn: unknown) => {
      if (String(fn).includes('password')) return state.login;
      return state.clicked ? !!o.page?.captchaAfterClick : state.captchaAtLoad;
    }),
  };
  const adapter: any = {
    id: 'greenhouse',
    plan: vi.fn(async () => ({ ref: { ats: 'greenhouse', boardToken: 'acme', jobId: '1' }, applyUrl: 'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1', fields: o.fields ?? FIELDS })),
    fill: vi.fn(async (_p: unknown, _pl: unknown, values: { key: string }[]) => {
      order.push('fill');
      return { filled: values.map((v) => v.key), failed: [] };
    }),
    submit: vi.fn(async () => {
      order.push('submit');
      state.clicked = true;
    }),
    confirm: vi.fn(async () => ({ status: 'submitted' })),
    ...o.adapter,
  };
  const prisma: any = {
    qAEntry: { findMany: vi.fn(async () => o.qa ?? []) },
    resume: {
      findFirst: vi.fn(async () => o.appResume ?? null),
      findMany: vi.fn(async () => [
        { id: 'r1', type: 'master', fileUrl: o.fileKey === undefined ? 'resumes/u1/cv.pdf' : o.fileKey, rawText: o.resumeText ?? RESUME_TEXT, contentJson: o.contentJson ?? '{}' },
      ]),
    },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    jobPreference: { findUnique: vi.fn(async () => (o.locations === undefined ? null : { locations: o.locations })) },
    autopilotSettings: { findUnique: vi.fn(async () => o.settings ?? { mode: 'full_auto', autoApplyThreshold: 85, dryRun: false }) },
    inboxItem: {
      findFirst: vi.fn(async () => (o.approvedItem ? { response: { approved: true }, resolvedAt: o.approvalResolvedAt ?? new Date() } : null)),
      findMany: vi.fn(async () => o.parks ?? []),
    },
  };
  const inbox: any = {
    createQuestionItem: vi.fn(async () => ({})),
    createApprovalItem: vi.fn(async () => ({})),
    createItem: vi.fn(async () => ({})),
  };
  const notifications: any = { notify: vi.fn(async () => {}) };
  const parking = new ParkingService(inbox, notifications);
  const gate = new SubmitGateService(prisma, parking);
  const profiles: any = {
    get: vi.fn(async () => ({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', city: 'London', country: 'United Kingdom' })),
  };
  const llm: any = o.llm ?? { generateJSON: vi.fn(async () => ({ answers: [] })) };
  const cleanup = vi.fn(async () => {});
  const storage: any = { downloadToTempFile: vi.fn(async () => ({ path: '/tmp/cv.pdf', cleanup })), uploadFile: vi.fn(async (k: string) => k) };
  const runner = new AtsRunnerService(prisma, {} as any, profiles, llm, storage, parking, gate, o.gmail, o.personal, o.codes, o.humanCheck);

  const markSubmitAttempt = vi.fn(async () => {
    order.push('mark');
  });
  const timeline = vi.fn(async (_s: string, _d?: string): Promise<unknown> => undefined);
  const input: AtsRunInput = {
    application: {
      id: 'a1',
      userId: 'u1',
      resumeId: o.applicationResumeId ?? null,
      matchScore: o.matchScore === undefined ? 90 : o.matchScore,
      matchSource: o.matchSource ?? 'ai',
      matchReason: 'Strong Rust match',
      job: { title: 'Rust Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', platform: 'greenhouse', description: 'Build payments in Rust', company: { name: 'Acme' } },
    } as any,
    adapter,
    ref: { ats: 'greenhouse', boardToken: 'acme', jobId: '1' },
    userInitiated: o.userInitiated ?? false,
    newPage: vi.fn(async () => page),
    markSubmitAttempt,
    timeline,
    emit: vi.fn(),
    stats: { fieldsTotal: 0, fieldsFilled: 0 },
  };
  const run = async (): Promise<{ outcome?: RunOutcome; abort?: RunAbort }> => {
    try {
      return { outcome: await runner.run(input) };
    } catch (e) {
      if (e instanceof RunAbort) return { abort: e };
      throw e;
    }
  };
  return { run, timeline, adapter, prisma, inbox, notifications, llm, storage, cleanup, markSubmitAttempt, order, input, page };
}

const outcomeOf = (r: { abort?: RunAbort }) => r.abort!.outcome as Extract<RunOutcome, { kind: 'needs_input' }>;

beforeEach(() => vi.clearAllMocks());

describe('AtsRunner: happy path', () => {
  it('plans, fills profile answers + resume, marks the attempt BEFORE the click, and returns submitted', async () => {
    const t = build();
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    expect(t.order).toEqual(['goto', 'fill', 'mark', 'submit']);
    const values = t.adapter.fill.mock.calls[0][2];
    expect(values).toEqual(
      expect.arrayContaining([
        { key: 'first_name', value: 'Ada' },
        { key: 'email', value: 'ada@example.com' },
        { key: 'resume', value: { filePath: '/tmp/cv.pdf' } },
      ]),
    );
    expect(values.find((v: any) => v.key === 'linkedin')).toBeUndefined(); // optional + unknown stays empty
    expect(t.cleanup).toHaveBeenCalled();
    expect(t.input.stats).toEqual({ fieldsTotal: 4, fieldsFilled: 3 });
  });

  it('calls discoverFields (Ashby) and uses the completed field list', async () => {
    const discovered = [F({ key: 'first_name', label: 'First Name' }), F({ key: 'extra_q', label: 'Preferred pronouns', required: false })];
    const discoverFields = vi.fn(async (_p: unknown, plan: any) => ({ ...plan, fields: discovered }));
    const t = build({ adapter: { discoverFields } });
    const r = await t.run();
    expect(discoverFields).toHaveBeenCalledTimes(1);
    expect(r.outcome).toEqual({ kind: 'submitted' });
    expect(t.input.stats.fieldsTotal).toBe(2);
    expect(t.order.indexOf('goto')).toBeLessThan(t.order.indexOf('fill'));
  });
});

describe('AtsRunner: derived answers and grounding', () => {
  const history = JSON.stringify({ experience: [{ company: 'Initech' }, { company: 'Acme Corp Labs' }].slice(0, 1) });
  const employed = F({ key: 'q_emp', label: 'Have you ever worked at or been contracted by Acme?', fieldType: 'radio', options: [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }] });
  const office = F({ key: 'q_off', label: 'Are you able to work from our Bangalore office?', fieldType: 'radio', options: [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }] });

  it('answers from work history and preferred locations without asking or calling the model', async () => {
    const t = build({ fields: [...FIELDS, employed, office], contentJson: history, resumeText: 'Worked at Initech on data pipelines.', locations: '["Hyderabad","Bengaluru"]' });
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    const values = (t.adapter.fill as any).mock.calls[0][2];
    expect(values).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'q_emp', value: 'No' }), expect.objectContaining({ key: 'q_off', value: 'Yes' })]));
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
  });

  it('asks when there is no evidence (no work history, no preferred location)', async () => {
    const t = build({ fields: [...FIELDS, employed, office], contentJson: '{}', locations: '["Remote"]' });
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('question_unanswered');
    const asked = (t.inbox.createQuestionItem as any).mock.calls[0][2].map((q: any) => q.key);
    expect(asked.sort()).toEqual(['q_emp', 'q_off']);
  });

  it('the model may ground an answer in a previous Q&A answer', async () => {
    const llm = { generateJSON: vi.fn(async () => ({ answers: [{ key: 'q_x', answer: 'Kafka', evidence: 'I mostly use Kafka for streaming' }] })) };
    const x = F({ key: 'q_x', label: 'Which messaging system do you prefer?' });
    const t = build({ fields: [...FIELDS, x], llm, qa: [{ question: 'Favourite tool?', answer: 'I mostly use Kafka for streaming' }] });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect((llm.generateJSON as any).mock.calls[0][2]).toContain('I mostly use Kafka for streaming');
  });
});

describe('AtsRunner: questions only the user may answer', () => {
  const YN = [{ label: 'Yes', value: '1' }, { label: 'No', value: '0' }];
  const cases: [string, ApplyField][] = [
    ['visa', F({ key: 'q', label: 'Will you now or in the future require visa sponsorship?', fieldType: 'select', options: YN })],
    ['signature', F({ key: 'q', label: 'Please Review the NDA and indicate your agreement by typing your full name below' })],
    ['terms', F({ key: 'q', label: 'I acknowledge the Privacy Notice', fieldType: 'checkbox' })],
    ['demographic', F({ key: 'q', label: 'Gender', fieldType: 'select', options: YN })],
  ];
  it.each(cases)('%s: hands over before filling or asking the model, even with a saved answer', async (_kind, field) => {
    const other = F({ key: 'q_rust', label: 'How many years have you used Rust in production?' });
    const t = build({ fields: [...FIELDS, other, field], qa: [{ question: field.label, answer: 'Yes' }] });
    expect(outcomeOf(await t.run()).reason).toBe('requires_extension');
    expect(t.adapter.fill).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
    expect(t.inbox.createQuestionItem).not.toHaveBeenCalled();
    const item = (t.inbox.createItem as any).mock.calls[0][1];
    expect(item).toMatchObject({ kind: 'login', payload: { reason: 'user_only_questions', onlyYou: [expect.any(String)] } });
  });
  it('an optional one is left blank and the run goes on', async () => {
    const t = build({ fields: [...FIELDS, { ...cases[3][1], required: false }] });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect((t.adapter.fill as any).mock.calls[0][2].map((v: any) => v.key)).not.toContain('q');
  });
});

describe('AtsRunner: unknown required fields', () => {
  const unknownFields = [...FIELDS, F({ key: 'q_rust', label: 'How many years have you used Rust in production?', fieldType: 'text' })];

  it('parks as an Inbox question BEFORE filling anything, and notifies', async () => {
    const t = build({ fields: unknownFields });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ kind: 'needs_input', reason: 'question_unanswered', inboxCreated: true });
    expect(t.adapter.fill).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
    expect(t.inbox.createQuestionItem).toHaveBeenCalledWith('u1', 'a1', [
      expect.objectContaining({ key: 'q_rust', fieldType: 'text', required: true }),
    ]);
    expect(t.notifications.notify).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'needs_input' }));
    expect(t.cleanup).toHaveBeenCalled();
  });

  it('uses saved Q&A answers instead of asking', async () => {
    const t = build({ fields: unknownFields, qa: [{ question: 'How many years have you used Rust in production?', answer: '4' }] });
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
  });

  it('LLM fallback: ONE batched call; grounded answers (verbatim evidence in the resume) are accepted', async () => {
    const llm = {
      generateJSON: vi.fn(async () => ({
        answers: [{ key: 'q_rust', answer: '4', evidence: 'payments platform in Rust at Acme Corp for four years' }],
      })),
    };
    const t = build({ fields: unknownFields, llm });
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    expect(llm.generateJSON).toHaveBeenCalledTimes(1);
    const call = (llm.generateJSON as any).mock.calls[0];
    expect(call[0]).toBe('field_decision');
    expect(call[4]).toEqual({ userId: 'u1' });
    expect(t.adapter.fill.mock.calls[0][2]).toEqual(expect.arrayContaining([{ key: 'q_rust', value: '4' }]));
  });

  it('LLM fallback: an answer without real evidence is rejected and the field goes to the user', async () => {
    const llm = { generateJSON: vi.fn(async () => ({ answers: [{ key: 'q_rust', answer: '10', evidence: 'ten years of Rust at Google' }] })) };
    const t = build({ fields: unknownFields, llm });
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('question_unanswered');
    expect(t.adapter.fill).not.toHaveBeenCalled();
  });

  it('LLM fallback: null answers and model errors both fall back to asking', async () => {
    for (const llm of [
      { generateJSON: vi.fn(async () => ({ answers: [{ key: 'q_rust', answer: null, evidence: null }] })) },
      { generateJSON: vi.fn(async () => { throw new Error('boom'); }) },
    ]) {
      const t = build({ fields: unknownFields, llm });
      expect(outcomeOf(await t.run()).reason).toBe('question_unanswered');
    }
  });

  it('LLM provider rate limit propagates so the orchestrator reschedules (does not ask the user)', async () => {
    const llm = { generateJSON: vi.fn(async () => { throw new LlmError('rate_limit', 'busy'); }) };
    const t = build({ fields: unknownFields, llm });
    await expect(t.run()).rejects.toBeInstanceOf(LlmError);
    expect(t.inbox.createQuestionItem).not.toHaveBeenCalled();
    expect(t.cleanup).toHaveBeenCalled();
  });

  it('select answers must exactly match an option label', async () => {
    const select = F({ key: 'q_level', label: 'Your seniority level', fieldType: 'select', options: [{ label: 'Senior', value: '1' }, { label: 'Junior', value: '2' }] });
    const bad = { generateJSON: vi.fn(async () => ({ answers: [{ key: 'q_level', answer: 'Staff', evidence: 'payments platform in Rust' }] })) };
    expect(outcomeOf(await build({ fields: [...FIELDS, select], llm: bad }).run()).reason).toBe('question_unanswered');
    const good = { generateJSON: vi.fn(async () => ({ answers: [{ key: 'q_level', answer: 'senior', evidence: 'payments platform in Rust' }] })) };
    const t = build({ fields: [...FIELDS, select], llm: good });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.adapter.fill.mock.calls[0][2]).toEqual(expect.arrayContaining([{ key: 'q_level', value: 'Senior' }]));
  });

  it('required checkboxes are asked, never guessed', async () => {
    const consent = F({ key: 'ack', label: 'I can work from the Pune office twice a week', fieldType: 'checkbox' });
    const t = build({ fields: [...FIELDS, consent] });
    expect(outcomeOf(await t.run()).reason).toBe('question_unanswered');
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
  });
});

describe('AtsRunner: documents', () => {
  it('parks with an info item when the resume file is missing', async () => {
    const t = build({ fileKey: null });
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('resume_missing');
    expect(t.inbox.createItem).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'info' }));
    expect(t.adapter.fill).not.toHaveBeenCalled();
  });

  it('skips an optional cover letter file, asks when it is required', async () => {
    const cover = (required: boolean) => F({ key: 'cover_letter', label: 'Cover Letter', fieldType: 'file', required });
    const ok = build({ fields: [...FIELDS, cover(false)] });
    expect((await ok.run()).outcome).toEqual({ kind: 'submitted' });
    expect(ok.adapter.fill.mock.calls[0][2].find((v: any) => v.key === 'cover_letter')).toBeUndefined();
    const needed = build({ fields: [...FIELDS, cover(true)] });
    expect(outcomeOf(await needed.run()).reason).toBe('document_required');
  });
});

describe('AtsRunner: fill failures', () => {
  it('a required field that fails to fill parks with an info item listing the labels', async () => {
    const t = build({
      adapter: { fill: vi.fn(async () => ({ filled: ['email'], failed: [{ key: 'first_name', error: 'No option matching "x"' }] })) },
    });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'fill_failed', inboxCreated: true });
    expect(t.inbox.createItem).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'info', title: expect.stringContaining('First Name') }));
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
  });

  it('an optional field that fails does not stop the run', async () => {
    const t = build({
      adapter: { fill: vi.fn(async () => ({ filled: ['first_name'], failed: [{ key: 'linkedin', error: 'nope' }] })) },
    });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });
});

describe('AtsRunner: approval gate and dry run', () => {
  const review = { mode: 'review', autoApplyThreshold: 85, dryRun: false };

  it('review mode without an approved approval: creates an approval item and never clicks submit', async () => {
    const t = build({ settings: review });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'awaiting_approval', inboxCreated: true });
    expect(t.inbox.createApprovalItem).toHaveBeenCalledWith('u1', 'a1', expect.objectContaining({
      title: 'Ready to submit: Rust Engineer at Acme',
      matchScore: 90,
      matchReason: 'Strong Rust match',
      // the approval shows exactly what will be sent
      preview: expect.arrayContaining([expect.objectContaining({ label: 'First Name', required: true })]),
    }));
    expect(t.adapter.submit).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
  });

  it('an APPROVED approval item lets the system-initiated run submit', async () => {
    const t = build({ settings: review, approvedItem: true });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });

  it('a user-initiated run skips the approval gate', async () => {
    const t = build({ settings: review, userInitiated: true });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.inbox.createApprovalItem).not.toHaveBeenCalled();
  });

  it('auto_threshold: a score at/above the threshold submits, below it asks (unless user-initiated)', async () => {
    const settings = { mode: 'auto_threshold', autoApplyThreshold: 85, dryRun: false };
    expect((await build({ settings, matchScore: 90 }).run()).outcome).toEqual({ kind: 'submitted' });
    expect(outcomeOf(await build({ settings, matchScore: 70 }).run()).reason).toBe('awaiting_approval');
    expect(outcomeOf(await build({ settings, matchScore: null }).run()).reason).toBe('awaiting_approval');
    expect((await build({ settings, matchScore: 70, userInitiated: true }).run()).outcome).toEqual({ kind: 'submitted' });
    // A score AI did not make never submits unattended, however high it is; the user starting the run is their approval.
    for (const matchSource of ['rules', 'similarity']) {
      for (const mode of ['auto_threshold', 'full_auto']) {
        expect(outcomeOf(await build({ settings: { ...settings, mode }, matchScore: 95, matchSource }).run()).reason).toBe('awaiting_approval');
      }
    }
    expect((await build({ settings, matchScore: 95, matchSource: 'rules', userInitiated: true }).run()).outcome).toEqual({ kind: 'submitted' });
  });

  it('no autopilot settings row behaves like review mode', async () => {
    const t = build({ settings: null });
    // null -> `?? default` would be full_auto in this fake; make the fake return no row explicitly
    t.prisma.autopilotSettings.findUnique.mockResolvedValue(null);
    expect(outcomeOf(await t.run()).reason).toBe('awaiting_approval');
  });

  it('dryRun never submits, even for a user-initiated run', async () => {
    const t = build({ settings: { mode: 'full_auto', autoApplyThreshold: 85, dryRun: true }, userInitiated: true });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'dry_run', inboxCreated: true });
    expect(t.adapter.fill).toHaveBeenCalledTimes(1); // the form WAS filled to prove it works
    expect(t.adapter.submit).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
  });
});

describe('AtsRunner: submit outcomes', () => {
  it('confirm=error -> needs_input/submit_rejected KEEPING the double-submit marker (no submitNotSent), with an info item holding the messages', async () => {
    const t = build({ adapter: { confirm: vi.fn(async () => ({ status: 'error' as const, messages: ['This field is required'] })) } });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ kind: 'needs_input', reason: 'submit_rejected', inboxCreated: true });
    expect(outcomeOf(r).submitNotSent).toBeUndefined();
    expect(t.markSubmitAttempt).toHaveBeenCalledTimes(1);
    expect(t.inbox.createItem).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ kind: 'info', payload: expect.objectContaining({ messages: ['This field is required'] }) }),
    );
  });

  it('confirm=unknown -> needs_input/submit_unconfirmed (NOT flagged submitNotSent) + the check-your-email info item', async () => {
    const t = build({ adapter: { confirm: vi.fn(async () => ({ status: 'unknown' as const })) } });
    const r = await t.run();
    const o = outcomeOf(r);
    expect(o).toMatchObject({ reason: 'submit_unconfirmed', inboxCreated: true });
    expect(o.submitNotSent).toBeUndefined();
    expect(t.inbox.createItem).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ kind: 'info', title: expect.stringContaining('Check your email for a confirmation or security code') }),
    );
  });

  it('a throwing submit() is treated as unconfirmed: the attempt stays marked, no second click', async () => {
    const t = build({ adapter: { submit: vi.fn(async () => { throw new Error('detached'); }) } });
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('submit_unconfirmed');
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
    expect(t.markSubmitAttempt).toHaveBeenCalledTimes(1);
  });
});

describe('AtsRunner: captcha and login walls', () => {
  it('goes on once the user has answered the check from its picture', async () => {
    const o = { captchaAfterClick: true };
    const humanCheck = { ask: vi.fn(async () => { o.captchaAfterClick = false; return 'passed'; }) };
    const t = build({ page: o, humanCheck });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
    expect(t.inbox.createItem).not.toHaveBeenCalled();
  });

  it('gives up when time runs out, and says so on the item', async () => {
    const t = build({ page: { captchaAfterClick: true }, humanCheck: { ask: vi.fn(async () => 'timed_out') } });
    expect(outcomeOf(await t.run())).toMatchObject({ reason: 'captcha', submitNotSent: true });
    expect(t.inbox.createItem).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'captcha', payload: expect.objectContaining({ why: 'timed_out' }) }));
  });

  it('a visible captcha challenge on load parks with a captcha item (never solved)', async () => {
    const t = build({ page: { captchaAtLoad: true } });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'captcha', inboxCreated: true });
    expect(t.inbox.createItem).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'captcha' }));
    expect(t.adapter.fill).not.toHaveBeenCalled();
  });

  it('a challenge after the submit click parks as captcha with submitNotSent (the click was blocked)', async () => {
    const t = build({ page: { captchaAfterClick: true } });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'captcha', submitNotSent: true });
    expect(t.adapter.confirm).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).toHaveBeenCalledTimes(1);
  });

  it('a challenge that opens while waiting for the confirmation goes to the user too', async () => {
    const o = { captchaAfterClick: false };
    const t = build({ page: o, adapter: { confirm: vi.fn(async () => { o.captchaAfterClick = true; return { status: 'unknown' as const }; }) } });
    expect(outcomeOf(await t.run())).toMatchObject({ reason: 'captcha', submitNotSent: true });
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
  });

  it('a login wall parks as requires_extension with a login item { url, platform }', async () => {
    const t = build({ page: { login: true } });
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ reason: 'requires_extension', inboxCreated: true });
    expect(t.inbox.createItem).toHaveBeenCalledWith('u1', {
      kind: 'login',
      title: 'Apply in your browser',
      applicationId: 'a1',
      payload: { url: 'https://job-boards.greenhouse.io/acme/jobs/1', platform: 'greenhouse' },
    });
    expect(t.notifications.notify).toHaveBeenCalledTimes(1);
  });
});

describe('AtsRunner: post-confirm bookkeeping and run budget', () => {
  it('records the submitted question/answer rows on the SUBMITTED timeline entry', async () => {
    const t = build();
    await t.run();
    const call = t.timeline.mock.calls.find((c: any[]) => c[0] === 'SUBMITTED') as any[];
    expect(call).toBeDefined();
    expect(Array.isArray(call[2]?.submittedAnswers)).toBe(true);
  });

  it('a confirmed submit stays submitted when the timeline write throws', async () => {
    const t = build();
    t.timeline.mockImplementation(async (status: string) => {
      if (status === 'SUBMITTED') throw new Error('db down');
    });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });

  it('a confirmed submit stays submitted when emit throws', async () => {
    const t = build();
    t.input.emit = vi.fn((status: string) => {
      if (status === 'SUCCESS') throw new Error('ws down');
    });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });

  it('exceeding runBudgetMs between steps parks needs_input/timeout before any click', async () => {
    const t = build();
    t.input.budgetMs = 1000;
    t.input.startedAt = Date.now() - 5000;
    const r = await t.run();
    expect(outcomeOf(r)).toMatchObject({ kind: 'needs_input', reason: 'timeout' });
    expect(t.adapter.submit).not.toHaveBeenCalled();
    expect(t.markSubmitAttempt).not.toHaveBeenCalled();
  });

  it('within budget the run proceeds normally', async () => {
    const t = build();
    t.input.budgetMs = 60_000;
    t.input.startedAt = Date.now();
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });
});

describe('SubmitGate: stale approvals', () => {
  const review = { mode: 'review', autoApplyThreshold: 85, dryRun: false };
  const t0 = new Date('2026-01-01T10:00:00Z');
  const t1 = new Date('2026-01-01T11:00:00Z');
  const t2 = new Date('2026-01-01T12:00:00Z');

  it.each(['submit_rejected', 'fill_failed'])('an approval resolved BEFORE the latest %s park no longer counts', async (reason) => {
    const t = build({ settings: review, approvedItem: true, approvalResolvedAt: t0, parks: [{ payload: { reason }, createdAt: t1 }] });
    expect(outcomeOf(await t.run()).reason).toBe('awaiting_approval');
    expect(t.adapter.submit).not.toHaveBeenCalled();
  });

  it('an approval resolved AFTER the latest bad park still counts', async () => {
    const t = build({ settings: review, approvedItem: true, approvalResolvedAt: t2, parks: [{ payload: { reason: 'submit_rejected' }, createdAt: t1 }] });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });

  it('unrelated parks (dry_run, captcha) do not invalidate an approval', async () => {
    const t = build({ settings: review, approvedItem: true, approvalResolvedAt: t0, parks: [{ payload: { reason: 'dry_run' }, createdAt: t1 }] });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
  });
});

describe('submission preview and resume file name', () => {
  it('previews exactly the filled values, with uploads shown by file name', async () => {
    const { buildSubmissionPreview } = await import('./ats-runner.service');
    const plan: any = { fields: [
      { key: 'first_name', label: 'First Name', fieldType: 'text', required: true },
      { key: 'resume', label: 'Resume/CV', fieldType: 'file', required: true },
      { key: 'q1', label: 'Skills', fieldType: 'multiselect', required: false },
      { key: 'q2', label: 'Not filled', fieldType: 'text', required: false },
    ] };
    const values: any = [
      { key: 'first_name', value: 'Priya' },
      { key: 'resume', value: { filePath: '/tmp/qwikapply-x/Priya_Kapoor_Resume.pdf' } },
      { key: 'q1', value: ['Python', 'SQL'] },
      { key: 'q2', value: 'x' },
    ];
    expect(buildSubmissionPreview(plan, values, ['first_name', 'resume', 'q1'])).toEqual([
      { label: 'First Name', value: 'Priya', required: true },
      { label: 'Resume/CV', value: 'file: Priya_Kapoor_Resume.pdf', required: true },
      { label: 'Skills', value: 'Python, SQL', required: false },
    ]);
  });

  it('names the resume after the candidate', async () => {
    const { resumeFileName } = await import('./ats-runner.service');
    expect(resumeFileName({ firstName: 'Priya', lastName: 'Kapoor' }, '.pdf')).toBe('Priya_Kapoor_Resume.pdf');
    expect(resumeFileName({ firstName: 'José', lastName: "O'Neil" }, '.docx')).toBe('Jose_ONeil_Resume.docx');
    expect(resumeFileName(null, '.pdf')).toBe('Resume.pdf');
  });
});

describe('AtsRunnerService.resolveTarget', () => {
  const gh: any = { id: 'greenhouse', parseUrl: (u: string) => (u.includes('greenhouse.io') ? { boardToken: 'rubrik', jobId: '1' } : null) };
  const make = async () => {
    const { AtsRunnerService } = await import('./ats-runner.service');
    const svc: any = Object.create(AtsRunnerService.prototype);
    svc.registry = { forUrl: (u: string) => (u.includes('greenhouse.io') ? gh : null), all: () => [gh] };
    return svc;
  };

  it('uses the URL when it is an ATS URL', async () => {
    const svc = await make();
    expect(svc.resolveTarget('https://job-boards.greenhouse.io/rubrik/jobs/1')?.ref).toEqual({ ats: 'greenhouse', boardToken: 'rubrik', jobId: '1' });
  });

  it('falls back to the company board + posting id for custom career domains', async () => {
    const svc = await make();
    const r = svc.resolveTarget('https://www.rubrik.com/careers/job.8327940?gh_jid=8327940', '8327940', { platform: 'greenhouse', atsProvider: 'greenhouse', atsBoardToken: 'rubrik' });
    expect(r?.ref).toEqual({ ats: 'greenhouse', boardToken: 'rubrik', jobId: '8327940' });
  });

  it('returns null without a known board or posting id', async () => {
    const svc = await make();
    expect(svc.resolveTarget('https://www.rubrik.com/careers/x', null, { atsProvider: 'greenhouse', atsBoardToken: 'rubrik' })).toBeNull();
    expect(svc.resolveTarget('https://www.rubrik.com/careers/x', '1', { platform: 'custom' })).toBeNull();
  });
});

describe('AtsRunner: Greenhouse security code', () => {
  const challenge = { status: 'security_code', messages: ['Security code required'] };
  const gmailOf = (over: any = {}) => ({
    getStatus: vi.fn(async () => ({ configured: true, mode: 'oauth', email: 'a@b.c', status: 'active' })),
    waitForSecurityCode: vi.fn(async () => 'AbCd1234'),
    ...over,
  });
  const itemOf = (t: ReturnType<typeof build>) => (t.inbox.createItem.mock.calls[0] as any[])[1];

  it('Gmail connected and the code arrives: enters it and returns submitted; submit clicked once', async () => {
    const gmail = gmailOf();
    const enterSecurityCode = vi.fn(async () => ({ status: 'submitted' }));
    const t = build({ gmail, adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode } as any });
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    expect(enterSecurityCode).toHaveBeenCalledWith(expect.anything(), 'AbCd1234');
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
    expect(t.inbox.createItem).not.toHaveBeenCalled();
    const [uid, opts] = gmail.waitForSecurityCode.mock.calls[0] as any[];
    expect(uid).toBe('u1');
    expect(opts.timeoutMs).toBeLessThanOrEqual(180_000);
    expect(opts.sinceDate).toBeInstanceOf(Date);
  });

  it('after entering the code a validation error parks submit_rejected as usual', async () => {
    const t = build({
      gmail: gmailOf(),
      adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode: vi.fn(async () => ({ status: 'error', messages: ['Bad'] })) } as any,
    });
    expect(outcomeOf(await t.run()).reason).toBe('submit_rejected');
  });

  it('no Gmail connected: parks with the security-code item telling the user to connect Gmail; marker kept; no waiting', async () => {
    const gmail = gmailOf({ getStatus: vi.fn(async () => ({ configured: false, mode: 'none', email: null, status: 'not_configured' })) });
    const enterSecurityCode = vi.fn();
    const t = build({ gmail, adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode } as any });
    const out = outcomeOf(await t.run());
    expect(out).toMatchObject({ kind: 'needs_input', reason: 'submit_unconfirmed' });
    expect(out.submitNotSent).toBeUndefined();
    expect(gmail.waitForSecurityCode).not.toHaveBeenCalled();
    expect(enterSecurityCode).not.toHaveBeenCalled();
    expect(t.inbox.createItem).toHaveBeenCalledTimes(1);
    const item = itemOf(t);
    expect(item.kind).toBe('info');
    expect(item.title).toBe('Enter the security code Greenhouse emailed you');
    expect(item.payload.reason).toBe('security_code');
    expect(item.payload.message).toMatch(/Connect Gmail/);
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
  });

  it('no GmailService at all behaves like not connected', async () => {
    const t = build({ adapter: { confirm: vi.fn(async () => challenge) } as any });
    const out = outcomeOf(await t.run());
    expect(out.reason).toBe('submit_unconfirmed');
    expect(itemOf(t).payload.reason).toBe('security_code');
  });

  it('the code never arrives (timeout): parks with the item, without the connect-Gmail advice', async () => {
    const gmail = gmailOf({ waitForSecurityCode: vi.fn(async () => null) });
    const enterSecurityCode = vi.fn();
    const t = build({ gmail, adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode } as any });
    const out = outcomeOf(await t.run());
    expect(out.reason).toBe('submit_unconfirmed');
    expect(enterSecurityCode).not.toHaveBeenCalled();
    expect(itemOf(t).title).toBe('Enter the security code Greenhouse emailed you');
    expect(itemOf(t).payload.message).not.toMatch(/Connect Gmail/);
    expect(t.inbox.createItem).toHaveBeenCalledTimes(1);
  });

  it('asks on Telegram when Gmail has no code, enters what the user sends on that form, and says it is done', async () => {
    const codes = { ask: vi.fn(async () => true), take: vi.fn(async () => 'WxYz5678'), close: vi.fn(async () => undefined) };
    const enterSecurityCode = vi.fn(async () => ({ status: 'submitted' }));
    const t = build({ gmail: gmailOf({ waitForSecurityCode: vi.fn(async () => null) }), adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode } as any, codes } as any);
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(enterSecurityCode).toHaveBeenCalledWith(expect.anything(), 'WxYz5678');
    expect(codes.close).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(t.timeline.mock.calls)).not.toContain('WxYz5678');
  });

  it('a wrong code (challenge still showing) parks instead of looping', async () => {
    const enterSecurityCode = vi.fn(async () => challenge);
    const t = build({ gmail: gmailOf(), adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode } as any });
    expect(outcomeOf(await t.run()).reason).toBe('submit_unconfirmed');
    expect(enterSecurityCode).toHaveBeenCalledTimes(1);
    expect(t.adapter.submit).toHaveBeenCalledTimes(1);
  });

  it('a throwing mailbox read or code entry parks (never re-clicks submit)', async () => {
    const t1 = build({ gmail: gmailOf({ waitForSecurityCode: vi.fn(async () => { throw new Error('boom'); }) }), adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode: vi.fn() } as any });
    expect(outcomeOf(await t1.run()).reason).toBe('submit_unconfirmed');
    const t2 = build({ gmail: gmailOf(), adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode: vi.fn(async () => { throw new Error('no inputs'); }) } as any });
    expect(outcomeOf(await t2.run()).reason).toBe('submit_unconfirmed');
    expect(t1.adapter.submit).toHaveBeenCalledTimes(1);
    expect(t2.adapter.submit).toHaveBeenCalledTimes(1);
  });

  it('the wait is bounded by the remaining run budget; an exhausted budget skips the wait', async () => {
    const gmail = gmailOf();
    const t = build({ gmail, adapter: { confirm: vi.fn(async () => challenge), enterSecurityCode: vi.fn(async () => ({ status: 'submitted' })) } as any });
    t.input.budgetMs = 60_000;
    t.input.startedAt = Date.now() - 20_000;
    await t.run();
    const timeout = (gmail.waitForSecurityCode.mock.calls[0] as any[])[1].timeoutMs;
    expect(timeout).toBeLessThanOrEqual(40_000);
    expect(timeout).toBeGreaterThan(30_000);

    const gmail2 = gmailOf();
    const t2 = build({ gmail: gmail2, adapter: { confirm: vi.fn(async () => { t2.input.startedAt = Date.now() - 120_000; return challenge; }), enterSecurityCode: vi.fn() } as any });
    t2.input.budgetMs = 60_000;
    t2.input.startedAt = Date.now();
    expect(outcomeOf(await t2.run()).reason).toBe('submit_unconfirmed');
    expect(gmail2.waitForSecurityCode).not.toHaveBeenCalled();
  });

  it('an adapter without enterSecurityCode parks', async () => {
    const t = build({ gmail: gmailOf(), adapter: { confirm: vi.fn(async () => challenge) } as any });
    expect(outcomeOf(await t.run()).reason).toBe('submit_unconfirmed');
  });
});


describe('AtsRunner: which resume file is sent', () => {
  const tailored = { id: 't1', type: 'tailored', name: 'Tailored - Acme - Rust Engineer', fileUrl: 'resumes/u1/t1.json', renderedFileKey: 'resumes/u1/tailored/t1.pdf' };

  it('uploads the tailored PDF when the application points at a tailored resume with a rendered file, keeping the candidate-based name', async () => {
    const t = build({ appResume: tailored, applicationResumeId: 't1' });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.storage.downloadToTempFile).toHaveBeenCalledWith('resumes/u1/tailored/t1.pdf', 'Ada_Lovelace_Resume.pdf');
    expect(t.timeline).toHaveBeenCalledWith('RESUME', expect.stringContaining('tailored version'));
  });

  it('falls back to the original file when the tailored resume has no rendered file', async () => {
    const t = build({ appResume: { ...tailored, renderedFileKey: null }, applicationResumeId: 't1' });
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.storage.downloadToTempFile).toHaveBeenCalledWith('resumes/u1/cv.pdf', 'Ada_Lovelace_Resume.pdf');
    expect(t.timeline).toHaveBeenCalledWith('RESUME', expect.stringContaining('original file'));
  });

  it('pickResumeFile ignores a rendered file on a master (the upload stays authoritative)', async () => {
    const { pickResumeFile } = await import('./ats-runner.service');
    const master = { type: 'master', name: 'cv.pdf', fileUrl: 'resumes/u1/m/original.pdf', renderedFileKey: 'resumes/u1/rendered/m.pdf' };
    expect(pickResumeFile(master, [master])).toEqual({ fileKey: 'resumes/u1/m/original.pdf', source: 'original', name: 'cv.pdf' });
    expect(pickResumeFile(null, [])).toEqual({ fileKey: null, source: null, name: null });
  });
});

describe('AtsRunner: failure screenshots', () => {
  it('captures a full-page screenshot under screenshots/<user>/<application>/ when the run parks, and records the key', async () => {
    const t = build({ fileKey: null }); // resume_missing park
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('resume_missing');
    expect(t.page.screenshot).toHaveBeenCalledWith(expect.objectContaining({ fullPage: true }));
    const key = (t.storage.uploadFile as any).mock.calls[0][0] as string;
    expect(key).toMatch(/^screenshots\/u1\/a1\/\d{4}-\d{2}-\d{2}T[\d-]+Z\.png$/);
    expect(t.prisma.applicationTimeline.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ applicationId: 'a1', status: 'SCREENSHOT', metadata: { screenshotKey: key } }),
    });
  });

  it('never screenshots after a confirmed submission', async () => {
    const t = build();
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.page.screenshot).not.toHaveBeenCalled();
    expect(t.storage.uploadFile).not.toHaveBeenCalled();
  });

  it('screenshots an unconfirmed submit and a failing screenshot never changes the outcome', async () => {
    const t = build({ adapter: { confirm: vi.fn(async () => ({ status: 'unknown' as const })) } });
    t.page.screenshot.mockRejectedValueOnce(new Error('page crashed'));
    const r = await t.run();
    expect(outcomeOf(r).reason).toBe('submit_unconfirmed');
    expect(t.page.screenshot).toHaveBeenCalledTimes(1);
    expect(t.prisma.applicationTimeline.create).not.toHaveBeenCalled();
  });
});

describe('AtsRunner: answering and agreeing by itself', () => {
  const personal = { context: async (_u: string, job: any, _h: any, signAs: string) => ({ saved: {}, use: { eligibility: false, legal: false, traits: false, privacyNotices: true, surveyConsent: true, jobContact: true, noAiInterviews: true, truthful: true, askTerms: true, handsFree: true }, company: job?.company?.name, signAs }) };
  const form = (fields: any[]) => ({ discoverFields: vi.fn(async (_p: unknown, plan: any) => ({ ...plan, fields })) });
  const open = F({ key: 'why', label: 'Describe a system you built', fieldType: 'textarea', required: true } as any);

  it('writes, agrees and signs, and keeps a record of each', async () => {
    const llm = { generateJSON: vi.fn(async (task: string) => (task === 'draft' ? { drafts: [{ key: 'why', draft: 'I built payment services in Rust.', evidence: ['payment services in Rust'] }] } : { answers: [] })) };
    const t = build({ personal, llm, resumeText: 'Built payment services in Rust.', adapter: form([open, F({ key: 'terms', label: 'I agree to the terms and conditions', fieldType: 'checkbox', required: true } as any), F({ key: 'sig', label: 'Signature', required: true } as any)]) } as any);
    const r = await t.run();
    expect(r.outcome).toEqual({ kind: 'submitted' });
    const sent = (t.timeline.mock.calls as any[]).find((c) => c[0] === 'SUBMITTED')![2].submittedAnswers;
    expect(sent).toEqual([
      expect.objectContaining({ value: 'Ticked', by: 'agreed' }),
      expect.objectContaining({ value: 'Ada Lovelace', by: 'signed' }),
      expect.objectContaining({ value: 'I built payment services in Rust.', by: 'written' }),
    ]);
  });

  it('leaves a job alone when its terms bind the user', async () => {
    const t = build({ personal, adapter: form([F({ key: 'arb', label: 'I agree to the Arbitration Agreement', fieldType: 'checkbox', required: true } as any)]) } as any);
    const r = await t.run();
    expect(r.abort!.outcome).toMatchObject({ kind: 'skipped', reason: 'terms_binding' });
    expect(t.adapter.fill).not.toHaveBeenCalled();
    expect(t.inbox.createItem).not.toHaveBeenCalled();
  });
});

describe('AtsRunner: another try after a CAPTCHA', () => {
  it('starts from the answers it had, without asking the AI again', async () => {
    const field = F({ key: 'why', label: 'Which payments stack have you used?', fieldType: 'text', required: true } as any);
    const adapter = { discoverFields: vi.fn(async (_p: unknown, plan: any) => ({ ...plan, fields: [field] })) };
    const t = build({ adapter } as any);
    t.prisma.inboxItem.findFirst.mockImplementation(async ({ where }: any) => (where.kind === 'captcha' ? { payload: { kept: [{ key: 'why', label: field.label, value: 'Rust' }] } } : null));
    expect((await t.run()).outcome).toEqual({ kind: 'submitted' });
    expect(t.llm.generateJSON).not.toHaveBeenCalled();
    expect(t.adapter.fill.mock.calls[0][2]).toContainEqual({ key: 'why', value: 'Rust' });
  });
});
