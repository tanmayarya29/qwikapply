import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { InboxService } from './inbox.service';
import { questionIdentity, resolveAnswer } from '../profile/answer-resolver';

/** Minimal stateful in-memory Prisma fake for the models InboxService touches. */
function makeDb() {
  let n = 0;
  const items: any[] = [];
  const qa: any[] = [];
  const apps: any[] = [
    { id: 'a1', userId: 'u1', job: { title: 'Software Engineer', company: { name: 'Acme' } } },
    { id: 'a2', userId: 'u1', job: { title: 'Backend Dev', company: { name: 'Globex' } } },
    { id: 'a3', userId: 'u1', job: { title: 'SRE', company: { name: 'Initech' } } },
    { id: 'x1', userId: 'u2', job: { title: 'Other', company: { name: 'Other' } } },
  ];
  const match = (row: any, where: any = {}) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && 'not' in v) return row[k] !== v.not;
      if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k]);
      return row[k] === v;
    });
  const prisma: any = {
    application: {
      findFirst: vi.fn(async ({ where }: any) => apps.find((a) => match(a, where)) ?? null),
      update: vi.fn(async ({ where, data }: any) => Object.assign(apps.find((a) => a.id === where.id), data)),
    },
    applicationProfile: { findUnique: vi.fn(async () => ({ country: 'India' })) },
    inboxItem: {
      findFirst: vi.fn(async ({ where }: any) => items.find((i) => match(i, where)) ?? null),
      findMany: vi.fn(async ({ where, take, cursor, skip }: any) => {
        let rows = items.filter((i) => match(i, where)).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
        if (cursor) rows = rows.slice(rows.findIndex((r) => r.id === cursor.id) + (skip ?? 0));
        return take ? rows.slice(0, take) : rows;
      }),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `i${++n}`, status: 'open', response: null, resolvedAt: null, priority: 0, questionKey: null, createdAt: new Date(2025, 0, 1, 0, 0, n), ...data };
        items.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(items.find((i) => i.id === where.id), data)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const rows = items.filter((i) => match(i, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      }),
      groupBy: vi.fn(async ({ where }: any) => {
        const m = new Map<string, number>();
        items.filter((i) => match(i, where)).forEach((i) => m.set(i.kind, (m.get(i.kind) ?? 0) + 1));
        return [...m].map(([kind, c]) => ({ kind, _count: { _all: c } }));
      }),
    },
    qAEntry: {
      findMany: vi.fn(async ({ where }: any) => qa.filter((q) => match(q, where))),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `q${++n}`, ...data };
        qa.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(qa.find((q) => q.id === where.id), data)),
    },
  };
  return { prisma, items, qa, apps };
}

const Q = (key: string, label: string, extra: any = {}) => ({ key, label, fieldType: 'text', required: true, ...extra });

describe('InboxService', () => {
  let db: ReturnType<typeof makeDb>;
  let svc: InboxService;
  beforeEach(() => {
    db = makeDb();
    svc = new InboxService(db.prisma);
  });

  describe('createQuestionItem', () => {
    it('creates with title and questionKey from the first question', async () => {
      const item = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme? *'), Q('k2', 'Salary')]);
      expect(item.title).toBe('2 questions for Software Engineer at Acme');
      expect(item.questionKey).toBe('why acme');
      expect(item.kind).toBe('question');
      expect(db.items).toHaveLength(1);
    });
    it('singular title', async () => {
      const item = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      expect(item.title).toBe('1 question for Software Engineer at Acme');
    });
    it('merges into an existing open item for the same application', async () => {
      await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme?')]);
      const merged = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme?'), Q('k2', 'Favourite tool')]);
      expect(db.items).toHaveLength(1);
      expect((merged.payload as any).questions.map((q: any) => q.key)).toEqual(['k1', 'k2']);
      expect(merged.title).toBe('2 questions for Software Engineer at Acme');
    });
    it('does not merge into answered items or other applications', async () => {
      const a = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      db.items.find((i) => i.id === a.id).status = 'answered';
      await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      await svc.createQuestionItem('u1', 'a2', [Q('k1', 'Why?')]);
      expect(db.items).toHaveLength(3);
    });
    it("404s for another user's application", async () => {
      await expect(svc.createQuestionItem('u1', 'x1', [Q('k', 'Q')])).rejects.toBeInstanceOf(NotFoundException);
    });
    it('rejects empty questions', async () => {
      await expect(svc.createQuestionItem('u1', 'a1', [])).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('questions only the user may answer', () => {
    const VISA = 'Will you require visa sponsorship?';
    it('are dropped from the item; one with nothing else is refused', async () => {
      const item = await svc.createQuestionItem('u1', 'a1', [Q('v', VISA), Q('why', 'Why Acme?')]);
      expect((item.payload as any).questions.map((q: any) => q.key)).toEqual(['why']);
      await expect(svc.createQuestionItem('u1', 'a2', [Q('v', VISA)])).rejects.toBeInstanceOf(BadRequestException);
    });
    it('an older item hides them, and an answer sent anyway is not kept', async () => {
      const item = await svc.createQuestionItem('u1', 'a1', [Q('why', 'Why Acme?')]);
      db.items[0].payload.questions.push(Q('v', VISA));
      expect(((await svc.list('u1')).items[0].payload as any).questions.map((q: any) => q.key)).toEqual(['why']);
      await svc.answer('u1', item.id, { answers: { why: 'I love the mission', v: 'No' } } as any);
      expect(db.qa.map((q) => q.question)).toEqual(['Why Acme?']);
      expect(db.items[0].response).toEqual({ answers: { why: 'I love the mission' } });
    });
    it('another application that also needs one is not resolved by the batch', async () => {
      const a = await svc.createQuestionItem('u1', 'a1', [Q('why', 'Why Acme?')]);
      await svc.createQuestionItem('u1', 'a2', [Q('why2', 'Why Acme?')]);
      await svc.createQuestionItem('u1', 'a3', [Q('why3', 'Why Acme?')]);
      db.items[2].payload.questions.push(Q('v', VISA));
      const res = await svc.answer('u1', a.id, { answers: { why: 'I love the mission' } } as any);
      expect(res.resolvedApplicationIds.sort()).toEqual(['a1', 'a2']);
    });
  });

  describe('approval and generic items', () => {
    it('one open approval per application', async () => {
      await svc.createApprovalItem('u1', 'a1', { title: 'Approve', matchScore: 80, matchReason: 'good' });
      await svc.createApprovalItem('u1', 'a1', { title: 'Approve again', matchScore: 82, matchReason: 'better' });
      expect(db.items).toHaveLength(1);
      expect(db.items[0].payload).toEqual({ matchScore: 82, matchReason: 'better' });
      expect(db.items[0].title).toBe('Approve again');
    });
    it('createItem for login/captcha/info', async () => {
      const i = await svc.createItem('u1', { kind: 'login', title: 'Log in to Lever', applicationId: 'a1', payload: { platform: 'lever' } });
      expect(i).toMatchObject({ kind: 'login', applicationId: 'a1', payload: { platform: 'lever' } });
      await expect(svc.createItem('u1', { kind: 'info', title: 't', applicationId: 'x1' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.createItem('u1', { kind: 'bogus' as any, title: 't' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('list / counts', () => {
    it('lists newest first, scoped to the user, with pagination', async () => {
      await svc.createItem('u1', { kind: 'info', title: 'one' });
      await svc.createItem('u1', { kind: 'info', title: 'two' });
      await svc.createItem('u1', { kind: 'captcha', title: 'three' });
      await svc.createItem('u2', { kind: 'info', title: 'other' });
      const p1 = await svc.list('u1', { limit: 2 });
      expect(p1.items.map((i: any) => i.title)).toEqual(['three', 'two']);
      expect(p1.nextCursor).toBe(p1.items[1].id);
      const p2 = await svc.list('u1', { limit: 2, cursor: p1.nextCursor! });
      expect(p2.items.map((i: any) => i.title)).toEqual(['one']);
      expect(p2.nextCursor).toBeNull();
    });
    it('filters by status/kind, clamps limit, includes job and company', async () => {
      await svc.list('u1', { status: 'open', kind: 'question', limit: 500 });
      const arg = db.prisma.inboxItem.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({ userId: 'u1', status: 'open', kind: 'question' });
      expect(arg.take).toBe(51);
      expect(arg.include.application.select.job.select.company).toBeTruthy();
    });
    it('says what is known about a visa, without the raw list records', async () => {
      const job = { id: 'j', title: 'SRE', countries: ['germany'], sponsorship: 'offered', sponsorshipQuote: 'We sponsor.', remote: false, company: { id: 'c', name: 'Acme', sponsorRecords: [] } };
      db.prisma.inboxItem.findMany.mockResolvedValueOnce([{ id: 'i', kind: 'info', payload: {}, application: { id: 'a1', job } }]);
      const [item] = (await svc.list('u1')).items;
      expect(item.application.job).toEqual({ id: 'j', title: 'SRE', company: { id: 'c', name: 'Acme' }, visa: expect.objectContaining({ status: 'offered', quote: 'We sponsor.' }), remote: null });
    });
    it('counts open items by kind', async () => {
      await svc.createItem('u1', { kind: 'info', title: 'a' });
      await svc.createItem('u1', { kind: 'captcha', title: 'b' });
      await svc.createItem('u1', { kind: 'captcha', title: 'c' });
      const dismissed = await svc.createItem('u1', { kind: 'captcha', title: 'd' });
      await svc.dismiss('u1', dismissed.id);
      expect(await svc.counts('u1')).toEqual({ total: 3, byKind: { question: 0, approval: 0, login: 0, captcha: 2, info: 1 } });
    });
  });

  describe('dismiss & ownership', () => {
    it('dismisses own item', async () => {
      const i = await svc.createItem('u1', { kind: 'info', title: 'a' });
      const res = await svc.dismiss('u1', i.id);
      expect(res.status).toBe('dismissed');
      expect(db.items[0].resolvedAt).toBeInstanceOf(Date);
    });
    it("404s on another user's item for dismiss and answer", async () => {
      const i = await svc.createItem('u2', { kind: 'info', title: 'a' });
      await expect(svc.dismiss('u1', i.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.answer('u1', i.id, {})).rejects.toBeInstanceOf(NotFoundException);
      expect(db.items[0].status).toBe('open');
    });
  });

  describe('answer: questions', () => {
    it('validates required keys', async () => {
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme?'), Q('k2', 'Hobby', { required: false })]);
      await expect(svc.answer('u1', i.id, { answers: {} })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.answer('u1', i.id, { answers: { k1: '   ' } })).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.answer('u1', i.id, {})).rejects.toBeInstanceOf(BadRequestException);
      expect(db.items[0].status).toBe('open');
      expect(db.qa).toHaveLength(0);
    });
    it('validates select/radio answers against options', async () => {
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Open to relocating?', { fieldType: 'radio', options: ['Yes', 'No'] })]);
      await expect(svc.answer('u1', i.id, { answers: { k1: 'Maybe' } })).rejects.toBeInstanceOf(BadRequestException);
      const res = await svc.answer('u1', i.id, { answers: { k1: 'No' } });
      expect(res.item.status).toBe('answered');
    });
    it('answers, saves to QA bank, returns resolved application ids', async () => {
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme?'), Q('k2', 'Hobby', { required: false })]);
      const res = await svc.answer('u1', i.id, { answers: { k1: ' The mission fits me ' } });
      expect(res.resolvedApplicationIds).toEqual(['a1']);
      expect(db.items[0]).toMatchObject({ status: 'answered', response: { answers: { k1: 'The mission fits me' } } });
      expect(db.items[0].resolvedAt).toBeInstanceOf(Date);
      expect(db.qa).toEqual([expect.objectContaining({ userId: 'u1', question: 'Why Acme?', answer: 'The mission fits me', source: 'user', category: 'custom' })]);
    });
    it('updates an existing QA entry matched by normalized question', async () => {
      db.qa.push({ id: 'old', userId: 'u1', question: 'why acme', answer: 'old', source: 'ai', category: 'custom' });
      db.qa.push({ id: 'theirs', userId: 'u2', question: 'Why Acme?', answer: 'x', source: 'user', category: 'custom' });
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why Acme? *')]);
      await svc.answer('u1', i.id, { answers: { k1: 'new long enough answer' } });
      expect(db.qa).toHaveLength(2);
      expect(db.qa[0]).toMatchObject({ id: 'old', answer: 'new long enough answer', source: 'user' });
      expect(db.qa[1].answer).toBe('x');
    });
    it('does not store file-type answers in the QA bank', async () => {
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Cover letter', { fieldType: 'file' })]);
      await svc.answer('u1', i.id, { answers: { k1: 'path long enough answer' } });
      expect(db.qa).toHaveLength(0);
    });
    it('does not take or reuse an answer that says too little, and shows what was said', async () => {
      const label = 'Describe your experience with GPU clusters';
      db.qa.push({ id: 'q', userId: 'u1', question: label, answer: 'agents', source: 'user', category: 'custom' });
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', label)]);
      expect((await svc.questions('u1'))[0].question).toMatchObject({ tooShort: 'agents' });
      await expect(svc.answer('u1', i.id, { answers: { k1: 'agents' } })).rejects.toBeInstanceOf(BadRequestException);
    });
    it('cannot answer twice', async () => {
      const i = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      await svc.answer('u1', i.id, { answers: { k1: 'a long enough answer' } });
      await expect(svc.answer('u1', i.id, { answers: { k1: 'b long enough answer' } })).rejects.toBeInstanceOf(ConflictException);
    });
    it('batches: resolves other open items fully covered by the same answers', async () => {
      const i1 = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why do you want to work here?'), Q('k2', 'Salary?')]);
      await svc.createQuestionItem('u1', 'a2', [Q('other-key', 'why do you want to work here')]); // covered
      await svc.createQuestionItem('u1', 'a3', [Q('z', 'Why do you want to work here?'), Q('y', 'Unrelated question')]); // not covered
      const res = await svc.answer('u1', i1.id, { answers: { k1: 'Room for real growth', k2: '100k' } });
      expect(res.resolvedApplicationIds.sort()).toEqual(['a1', 'a2']);
      const a2 = db.items.find((i) => i.applicationId === 'a2');
      expect(a2).toMatchObject({ status: 'answered', response: { answers: { 'other-key': 'Room for real growth' } } });
      expect(db.items.find((i) => i.applicationId === 'a3').status).toBe('open');
    });
    it('batching respects options of the other item', async () => {
      const i1 = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Notice period')]);
      await svc.createQuestionItem('u1', 'a2', [Q('k1', 'Notice period', { fieldType: 'select', options: ['30 days', '60 days'] })]);
      const res = await svc.answer('u1', i1.id, { answers: { k1: '2 weeks' } });
      expect(res.resolvedApplicationIds).toEqual(['a1']);
    });
    it('groups similar wordings (e.g. "Why ExampleCo?" and "Why do you want to work at ExampleCo?") with match percentage and settles both', async () => {
      await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why ExampleCo?', { fieldType: 'textarea' })]);
      await svc.createQuestionItem('u1', 'a2', [Q('k2', 'Why do you want to work at ExampleCo?', { fieldType: 'textarea' })]);
      await svc.createQuestionItem('u1', 'a3', [Q('k3', 'Why OtherCo?', { fieldType: 'textarea' })]);
      const gs = await svc.questions('u1');
      expect(gs).toHaveLength(2);
      const ex = gs.find((g) => g.question.label.includes('ExampleCo'))!;
      expect(ex.matchScore).toBeGreaterThanOrEqual(78);
      expect([...(ex.variants ?? [])].sort()).toEqual(['Why ExampleCo?', 'Why do you want to work at ExampleCo?']);
      const res = await svc.answerQuestions('u1', { [ex.id]: 'Great engineering culture and products.' });
      expect(res.resolvedApplicationIds.sort()).toEqual(['a1', 'a2']);
    });
    it('batching never touches other users', async () => {
      const i1 = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      db.items.push({ id: 'foreign', userId: 'u2', applicationId: 'x1', kind: 'question', status: 'open', payload: { questions: [Q('k1', 'Why?')] } });
      await svc.answer('u1', i1.id, { answers: { k1: 'a long enough answer' } });
      expect(db.items.find((i) => i.id === 'foreign').status).toBe('open');
    });
  });

  describe('answer: approval and others', () => {
    it('approval requires boolean', async () => {
      const i = await svc.createApprovalItem('u1', 'a1', { title: 'Approve' });
      await expect(svc.answer('u1', i.id, {})).rejects.toBeInstanceOf(BadRequestException);
    });
    it('approved -> resolved application', async () => {
      const i = await svc.createApprovalItem('u1', 'a1', { title: 'Approve' });
      const res = await svc.answer('u1', i.id, { approved: true });
      expect(res.resolvedApplicationIds).toEqual(['a1']);
      expect(db.items[0].response).toEqual({ approved: true });
    });
    it('rejected -> nothing to re-enqueue', async () => {
      const i = await svc.createApprovalItem('u1', 'a1', { title: 'Approve' });
      const res = await svc.answer('u1', i.id, { approved: false });
      expect(res.resolvedApplicationIds).toEqual([]);
      expect(res.item.status).toBe('answered');
    });
    it('login/captcha resolve the application, info does not', async () => {
      const l = await svc.createItem('u1', { kind: 'login', title: 'l', applicationId: 'a1' });
      const inf = await svc.createItem('u1', { kind: 'info', title: 'i', applicationId: 'a2' });
      expect((await svc.answer('u1', l.id, {})).resolvedApplicationIds).toEqual(['a1']);
      expect((await svc.answer('u1', inf.id, {})).resolvedApplicationIds).toEqual([]);
    });
  });

  describe('onResolved listeners', () => {
    it('notifies with batching ids and approved flag; errors are swallowed', async () => {
      const good = vi.fn();
      const bad = vi.fn().mockRejectedValue(new Error('boom'));
      svc.onResolved(bad);
      const off = svc.onResolved(good);
      const i1 = await svc.createQuestionItem('u1', 'a1', [Q('k1', 'Why?')]);
      await svc.createQuestionItem('u1', 'a2', [Q('k1', 'Why?')]);
      await svc.answer('u1', i1.id, { answers: { k1: 'a long enough answer' } });
      expect(good).toHaveBeenCalledWith({ userId: 'u1', kind: 'question', applicationIds: ['a1', 'a2'] });
      expect(bad).toHaveBeenCalled();

      const ap = await svc.createApprovalItem('u1', 'a3', { title: 'Approve' });
      await svc.answer('u1', ap.id, { approved: false });
      expect(good).toHaveBeenLastCalledWith({ userId: 'u1', kind: 'approval', applicationIds: ['a3'], approved: false });

      off();
      good.mockClear();
      const l = await svc.createItem('u1', { kind: 'captcha', title: 'c', applicationId: 'a1' });
      await svc.answer('u1', l.id, {});
      expect(good).not.toHaveBeenCalled();
    });
  });
});

describe('Q&A bank identity is shared with resolveAnswer (finding 7a)', () => {
  it.each([
    ['favouriteTool', ''],
    ['favourite_tool_used', ''],
    ['question_104[]', ''],
    ['k1', 'Do you know Kafka? *'],
  ])('an answer saved for key %s / label %j is found again by resolveAnswer', async (key, label) => {
    const db = makeDb();
    const svc = new InboxService(db.prisma);
    await svc.createQuestionItem('u1', 'a1', [Q(key, label)]);
    const item = db.items[0];
    await svc.answer('u1', item.id, { answers: { [key]: 'No' } } as any);
    expect(db.qa).toHaveLength(1);
    const found = resolveAnswer({ key, label, fieldType: 'text', required: true } as any, {} as any, db.qa as any);
    expect(found.answer).toBe('No');
    expect(found.source).toBe('qa');
  });

  it('questionIdentity: label wins, else the normalized key', () => {
    expect(questionIdentity('Why us? *', 'q1')).toBe('why us');
    expect(questionIdentity('', 'favouriteTool')).toBe('favourite tool');
    expect(questionIdentity(null, 'a_b-c')).toBe('a b c');
  });
});

describe('questions asked once for every waiting application', () => {
  const VISA = { personal: true, fieldType: 'select', options: ['Yes', 'No'] };
  function setup() {
    const db = makeDb();
    const known: any = { standing: {}, traits: [] };
    const personal: any = {
      clashes: vi.fn(async () => [] as unknown[]),
      saveExact: vi.fn(async () => undefined),
      known: vi.fn(async () => known),
      saveStanding: vi.fn(async (_u: string, given: any) => { Object.assign(known.standing, given); }),
    };
    const svc = new InboxService(db.prisma, personal);
    const resolved = vi.fn();
    svc.onResolved(resolved);
    return { db, personal, svc, resolved };
  }

  it('groups the same question, and keeps countries apart', async () => {
    const { svc } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('q1', 'Do you need sponsorship?', { ...VISA, country: 'india' }), Q('w', 'Why us?')]);
    await svc.createQuestionItem('u1', 'a2', [Q('q9', 'Do you need sponsorship?', { ...VISA, country: 'india' })]);
    await svc.createQuestionItem('u1', 'a3', [Q('q9', 'Do you need sponsorship?', { ...VISA, country: 'germany' })]);
    expect((await svc.questions('u1')).map((g) => [g.question.label, g.question.country]).sort()).toEqual([
      ['Do you need sponsorship?', 'germany'], ['Do you need sponsorship?', 'india'], ['Why us?', undefined],
    ].sort());
  });

  it('one answer frees every application it completes and shortens the others', async () => {
    const { db, svc, personal, resolved } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('q1', 'Do you need sponsorship?', { ...VISA, country: 'india' }), Q('w', 'Why us?')]);
    await svc.createQuestionItem('u1', 'a2', [Q('q9', 'Do you need sponsorship?', { ...VISA, country: 'india' })]);
    const visa = (await svc.questions('u1')).find((g) => g.question.personal)!;
    const r = await svc.answerQuestions('u1', { [visa.id]: 'No' });
    expect(r).toEqual({ saved: 1, resolvedApplicationIds: ['a2'] });
    expect(resolved).toHaveBeenCalledWith({ userId: 'u1', applicationIds: ['a2'], kind: 'question' });
    expect(db.items[0]).toMatchObject({ status: 'open', payload: { questions: [{ key: 'w' }] } });
    expect(personal.saveExact).toHaveBeenCalledWith('u1', [{ question: 'Do you need sponsorship?', country: 'india', answer: 'No' }]);
    // The answer itself is only in the encrypted store.
    expect(db.qa).toEqual([]);
    expect(JSON.stringify(db.items.map((i) => i.response))).not.toMatch(/"No"/);
  });

  it('refuses an answer the form does not offer, and changes nothing', async () => {
    const { db, svc } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('q1', 'Do you need sponsorship?', VISA)]);
    const [g] = await svc.questions('u1');
    await expect(svc.answerQuestions('u1', { [g.id]: 'Maybe' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.answerQuestions('u1', {})).rejects.toBeInstanceOf(BadRequestException);
    expect(db.items[0].status).toBe('open');
  });

  it('asks once what companies word differently, in our own words', async () => {
    const { db, svc, personal } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('r1', 'Do you have any family members who work at Okta?', { fieldType: 'radio', options: ['Yes', 'No'], personal: true })]);
    await svc.createQuestionItem('u1', 'a2', [Q('r2', 'Are you related to anyone employed by Tekion? Relatives include in-laws.', { fieldType: 'radio', options: ['Yes', 'No'], personal: true })]);
    const settler = vi.fn(async () => ['a1', 'a2']);
    svc.settleWith(settler);
    const groups = await svc.questions('u1');
    expect(groups).toHaveLength(1);
    expect(groups[0]).not.toHaveProperty('standing');
    const r = await svc.answerQuestions('u1', { [groups[0].id]: groups[0].question.options![1] });
    expect(personal.saveStanding).toHaveBeenCalledWith('u1', { relatives: false });
    expect(personal.saveExact).not.toHaveBeenCalled();
    expect(settler).toHaveBeenCalledWith('u1');
    expect(r.resolvedApplicationIds).toEqual(['a1', 'a2']);
    expect(db.qa).toEqual([]);
  });

  it('takes several choices up to the limit, one per line', async () => {
    const { db, svc } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('l', 'Select up to 2 languages you use', { fieldType: 'select', options: ['Go', 'Java', 'Ruby'] })]);
    const [g] = await svc.questions('u1');
    expect(g.question).toMatchObject({ multiple: true, max: 2 });
    await expect(svc.answerQuestions('u1', { [g.id]: 'Go\nJava\nRuby' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.answerQuestions('u1', { [g.id]: 'Go\nRuby' });
    expect(db.qa[0]).toMatchObject({ answer: 'Go\nRuby' });
    expect(db.items[0].status).toBe('answered');
  });

  it('takes one choice where the form takes one', async () => {
    const { svc } = setup();
    await svc.createQuestionItem('u1', 'a1', [Q('l', 'Your main language', { fieldType: 'select', options: ['Go', 'Java'] })]);
    const [g] = await svc.questions('u1');
    await expect(svc.answerQuestions('u1', { [g.id]: 'Go\nJava' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('leaves out what the app answers by itself, as long as the user lets it', async () => {
    const written = (known: any) => {
      const row = { id: 'i1', userId: 'u1', kind: 'question', status: 'open', createdAt: new Date(), applicationId: 'a1', payload: { questions: [{ key: 'w', label: 'Describe a tool you built', fieldType: 'textarea', required: true, draft: 'A tool.', written: true }, { key: 'o', label: 'Other offers?', fieldType: 'text', required: true }] }, application: { job: { title: 'Engineer', company: { name: 'Acme' } } } };
      return new InboxService({ inboxItem: { findMany: async () => [row] }, qAEntry: { findMany: async () => [] } } as any, { known: async () => known } as any);
    };
    const labels = async (handsFree: boolean) => (await written({ standing: {}, traits: [], handsFree }).questions('u1')).map((g) => g.question.label);
    expect(await labels(true)).toEqual(['Other offers?']);
    expect((await labels(false)).length).toBe(2);
  });

  describe('an employer’s terms', () => {
    const terms = (id: string, refusable = false) => Q('t', 'I agree to the NDA', { fieldType: 'radio', options: ['I agree', 'I don’t agree'], personal: true, terms: { id, company: 'Acme', refusable } });
    const start = async (refusable = false) => {
      const db = makeDb();
      db.apps.forEach((a) => (a.status = 'needs_input'));
      db.prisma.application.updateMany = vi.fn(async ({ where, data }: any) => {
        const rows = db.apps.filter((a) => a.id === where.id && a.userId === where.userId && where.status.in.includes(a.status));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      });
      const personal: any = { known: vi.fn(async () => null), saveTerms: vi.fn(async () => {}), saveExact: vi.fn(async () => {}), clashes: vi.fn(async () => []) };
      const svc = new InboxService(db.prisma, personal);
      await svc.createQuestionItem('u1', 'a1', [terms('nda', refusable)]);
      await svc.createQuestionItem('u1', 'a2', [terms('nda', refusable)]);
      await svc.createQuestionItem('u1', 'a3', [terms('other', refusable)]);
      db.items.forEach((i) => (i.application = db.apps.find((a) => a.id === i.applicationId)));
      return { db, svc, personal };
    };

    it('are asked once for the same text, and apart for another', async () => {
      const { svc } = await start();
      expect((await svc.questions('u1')).map((g) => g.jobs.length).sort()).toEqual([1, 2]);
    });

    it('agreed to: kept apart from other answers, and only those applications go on', async () => {
      const { db, svc, personal } = await start();
      const g = (await svc.questions('u1')).find((x) => x.jobs.length === 2)!;
      const r = await svc.answerQuestions('u1', { [g.id]: 'I agree' });
      expect(personal.saveTerms).toHaveBeenCalledWith('u1', [expect.objectContaining({ id: 'nda', company: 'Acme', agreed: true })]);
      expect(personal.saveExact).not.toHaveBeenCalled();
      expect(db.qa).toEqual([]);
      expect([...r.resolvedApplicationIds].sort()).toEqual(['a1', 'a2']);
    });

    it('turned down where the form takes only a yes: those applications end, the other still waits', async () => {
      const { db, svc } = await start();
      const g = (await svc.questions('u1')).find((x) => x.jobs.length === 2)!;
      const r = await svc.answerQuestions('u1', { [g.id]: 'I don’t agree' });
      expect(r.resolvedApplicationIds).toEqual([]);
      expect(db.apps.slice(0, 3).map((a) => a.status)).toEqual(['skipped', 'skipped', 'needs_input']);
      expect(db.items.map((i) => i.status)).toEqual(['answered', 'answered', 'open']);
    });

    it('turned down from one card: its application does not go on, nor do the others with the same text', async () => {
      const { db, svc } = await start();
      const r = await svc.answer('u1', db.items[0].id, { answers: { t: 'I don’t agree' } } as any);
      expect(r.resolvedApplicationIds ?? []).toEqual([]);
      expect(db.apps.slice(0, 3).map((a) => a.status)).toEqual(['skipped', 'skipped', 'needs_input']);
    });

    it('turned down where the form takes a no: the applications go on with that no', async () => {
      const { db, svc } = await start(true);
      const g = (await svc.questions('u1')).find((x) => x.jobs.length === 2)!;
      const r = await svc.answerQuestions('u1', { [g.id]: 'I don’t agree' });
      expect([...r.resolvedApplicationIds].sort()).toEqual(['a1', 'a2']);
      expect(db.apps[0].status).toBe('needs_input');
    });
  });
});
