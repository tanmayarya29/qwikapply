import { describe, expect, it, vi } from 'vitest';
import { PersonalAnswersService } from './personal-answers.service';

const VISA = { key: 'v', label: 'Will you require sponsorship now or in the future?', fieldType: 'select', options: ['Yes', 'No'], required: true, personal: true, country: 'india' };
const NOTICE = { key: 'n', label: 'What is your notice period?', fieldType: 'text', required: true };

function setup(items: any[], moved = 1) {
  let row: any = null;
  const prisma: any = {
    personalAnswers: {
      findUnique: vi.fn(async () => row),
      upsert: vi.fn(async ({ create, update }: any) => (row = { updatedAt: new Date(), ...(row ? { ...row, ...update } : create) })),
    },
    inboxItem: {
      findMany: vi.fn(async ({ where }: any) => items.filter((i) => i.kind === where.kind && i.status === 'open')),
      update: vi.fn(async ({ where, data }: any) => Object.assign(items.find((i) => i.id === where.id), data)),
      updateMany: vi.fn(async ({ where, data }: any) => Object.assign(items.find((i) => i.id === where.id), data)),
    },
    application: { updateMany: vi.fn(async () => ({ count: moved })) },
    applicationTimeline: { create: vi.fn() },
    $transaction: vi.fn(async (fn: any) => fn({ ...prisma, $executeRaw: vi.fn() })),
  };
  const crypto: any = { encryptJson: (v: unknown) => `sealed:${JSON.stringify(v)}`, decryptJson: (v: string) => JSON.parse(v.slice(7)) };
  const audit: any = { record: vi.fn() };
  return { svc: new PersonalAnswersService(prisma, crypto, audit), prisma, audit, items };
}

const ALL = { eligibility: true, legal: true, traits: true, privacyNotices: true };
const dto = (over = {}): any => ({ use: ALL, work: [{ country: 'India', authorized: true, sponsorship: false }], elsewhere: null, facts: {}, traits: {}, ...over });
const question = (id: string, questions: any[]) => ({ id, kind: 'question', status: 'open', applicationId: `app-${id}`, payload: { questions } });
const finish = (id: string, onlyYou: string[]) => ({ id, kind: 'login', status: 'open', applicationId: `app-${id}`, payload: { reason: 'user_only_questions', onlyYou } });

describe('saving the answers only the user can give', () => {
  it('releases the forms they complete and shortens the others', async () => {
    const { svc, items } = setup([question('1', [VISA]), question('2', [VISA, NOTICE]), question('3', [NOTICE])]);
    expect(await svc.save('u1', dto())).toEqual({ resumed: 1 });
    expect(items.map((i) => [i.status, i.payload.questions.length])).toEqual([['answered', 1], ['open', 1], ['open', 1]]);
  });

  it('changes nothing in the Inbox without permission to use them', async () => {
    const { svc, items } = setup([question('1', [VISA]), finish('2', [VISA.label])]);
    expect(await svc.save('u1', dto({ use: { eligibility: false, legal: false, traits: false, privacyNotices: false } }))).toEqual({ resumed: 0 });
    expect(items.every((i) => i.status === 'open')).toBe(true);
  });

  it('sends back forms that waited on the employer’s page, but not one with a signature', async () => {
    const { svc, items } = setup([finish('1', [VISA.label]), finish('2', [VISA.label, 'Signature'])]);
    expect(await svc.save('u1', dto())).toEqual({ resumed: 1 });
    expect(items.map((i) => i.status)).toEqual(['answered', 'open']);
  });

  it('opens forms again that the app can finish by now, once', async () => {
    const old = new Date('2026-12-24T00:00:00Z');
    const card = (id: string, payload: object, createdAt = old) => ({ id, userId: 'u1', kind: 'login', status: 'open', applicationId: `app-${id}`, createdAt, payload });
    const only = (...onlyYou: string[]) => ({ reason: 'user_only_questions', onlyYou });
    const texts = 'I consent to receive recruiting SMS messages from Acme';
    const { svc, items, prisma } = setup([]);
    items.push(card('1', only(texts)), card('2', only(texts, 'Signature')), card('3', { reason: 'fill_failed' }), card('4', only(texts), new Date('2030-01-01')));
    prisma.inboxItem.findMany = vi.fn(async ({ where }: any) => items.filter((i) => i.status === 'open' && i.createdAt < where.createdAt.lt && where.OR.some((o: any) => o.payload.equals === i.payload.reason)));
    expect(await svc.retryAfterUpdate()).toBe(2);
    expect(items.map((i) => i.status)).toEqual(['answered', 'open', 'answered', 'open']);
    expect(await svc.retryAfterUpdate()).toBe(0);
  });

  it('leaves an application alone that is no longer waiting', async () => {
    const { svc, items } = setup([question('1', [VISA])], 0);
    expect(await svc.save('u1', dto())).toEqual({ resumed: 0 });
    expect(items[0].status).toBe('open');
  });

  it('keeps no answer in the audit log and refuses an unknown country or choice', async () => {
    const { svc, audit } = setup([]);
    await svc.save('u1', dto({ traits: { gender: 'decline' } }));
    expect(JSON.stringify(audit.record.mock.calls)).not.toMatch(/india|decline/i);
    await expect(svc.save('u1', dto({ work: [{ country: 'Ruritania', authorized: true, sponsorship: false }] }))).rejects.toThrow(/country/);
    await expect(svc.save('u1', dto({ traits: { gender: 'x' } }))).rejects.toThrow(/not one of/);
  });
});
