import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { matchTyped, questionMessage } from './question-message';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramCodesService } from './telegram-codes.service';
import { TelegramQuestionsService } from './telegram-questions.service';

const group = (id: string, q: any = {}, companies = ['Acme']) => ({
  id,
  question: { key: id, label: `Question ${id}?`, fieldType: 'select', options: ['Yes', 'No'], required: true, ...q },
  jobs: companies.map((company, i) => ({ applicationId: `${id}-${i}`, title: 'Engineer', company })),
});

function build(groups: any[], settings: any = { quietStart: null, quietEnd: null }) {
  const rows: any[] = [];
  const store = new Map<string, string>();
  let nextId = 100;
  let handler: any;
  const match = (row: any, w: any) => Object.entries(w).every(([k, v]: any) => (v?.in ? v.in.includes(row[k]) : row[k] === v));
  const prisma: any = {
    user: {
      findMany: vi.fn(async () => [{ id: 'u1', telegramChatId: '7', notificationSettings: settings, autopilotSettings: { timezone: 'Asia/Kolkata' } }]),
      findUnique: vi.fn(async () => ({ telegramChatId: '7' })),
    },
    telegramMessage: {
      findMany: vi.fn(async ({ where }: any) => rows.filter((r) => match(r, where))),
      findUnique: vi.fn(async ({ where }: any) => rows.find((r) => match(r, where.userId_kind_ref)) ?? null),
      update: vi.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
      updateMany: vi.fn(async ({ where, data }: any) => rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data))),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const hit = rows.find((r) => match(r, where.userId_kind_ref));
        if (hit) return Object.assign(hit, update);
        rows.push({ id: `r${rows.length}`, state: 'waiting', ...create });
      }),
    },
  };
  const items: any[] = [];
  prisma.inboxItem = {
    findMany: vi.fn(async () => items.filter((i) => i.status === 'open')),
    findFirst: vi.fn(async ({ where }: any) => items.find((i) => i.id === where.id && i.status === where.status) ?? null),
    updateMany: vi.fn(async ({ where, data }: any) => items.filter((i) => i.id === where.id).forEach((i) => Object.assign(i, data))),
  };
  prisma.application = { updateMany: vi.fn(async () => ({ count: 1 })) };
  prisma.applicationTimeline = { create: vi.fn(async () => undefined) };
  const applications: any = { updateStatus: vi.fn(async () => undefined) };
  const ephemeral: any = {
    set: async (k: string, v: string) => { store.set(k, v); },
    del: async (k: string) => { store.delete(k); },
    consume: async (k: string) => { const v = store.get(k) ?? null; store.delete(k); return v; },
    acquireLock: async (k: string) => !store.has(k) && !!store.set(k, '1'),
  };
  const telegram: any = {
    onReply: (h: any) => { handler = h; },
    isEnabled: () => true,
    isUsedElsewhere: () => false,
    sendWithButtons: vi.fn(async (_chatId: string, _text: string, _buttons?: any) => nextId++),
    editMessage: vi.fn(async () => undefined),
    deleteMessage: vi.fn(async () => undefined),
  };
  let open = groups;
  const inbox: any = {
    questions: vi.fn(async () => open),
    answerQuestions: vi.fn(async (_u: string, given: any) => { open = open.filter((g) => given[g.id] === undefined); return { saved: 1, resolvedApplicationIds: ['a1', 'a2'] }; }),
  };
  const codes = new TelegramCodesService(prisma, telegram, ephemeral);
  const svc = new TelegramQuestionsService(prisma, inbox, telegram, codes, new TelegramCaptchasService(prisma, telegram, applications), ephemeral);
  svc.onModuleInit();
  const say = (r: any) => handler({ userId: 'u1', chatId: '7', messageId: 900, ...r });
  return { items, applications, svc, codes, say, rows, telegram, inbox, prisma, store, setOpen: (g: any[]) => { open = g; } };
}

const NOON = new Date('2026-12-25T06:30:00Z'); // 12:00 in India
const buttonsOf = (call: any[]) => (call[2] ?? []).flat();

describe('questions on Telegram', () => {
  let t: ReturnType<typeof build>;
  beforeEach(() => { t = build([group('aaaa', {}, ['Okta', 'Druva']), group('bbbb', { fieldType: 'text', options: undefined })]); });

  it('asks one at a time, with a button for each option, and never twice', async () => {
    await t.svc.run(NOON);
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(1);
    const call = t.telegram.sendWithButtons.mock.calls[0];
    expect(call[1]).toContain('Okta, Druva ask:');
    expect(buttonsOf(call).map((b: any) => b.text)).toEqual(['Yes', 'No', 'Skip for now']);
    expect(buttonsOf(call).every((b: any) => Buffer.byteLength(b.data) <= 64)).toBe(true);
  });

  it('a pressed option is saved like an Inbox answer, and the next question follows', async () => {
    await t.svc.run(NOON);
    await t.say({ pressed: 'q:aaaa:1', messageId: 100 });
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { aaaa: 'No' });
    expect(t.telegram.editMessage.mock.calls[0][2]).toContain('2 applications can go on');
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(2);
    await t.say({ pressed: 'q:aaaa:0', messageId: 100 });
    expect(t.inbox.answerQuestions).toHaveBeenCalledTimes(1);
  });

  it('a typed answer counts at once as a reply, and otherwise only after a yes', async () => {
    t.setOpen([group('bbbb', { fieldType: 'text', options: undefined })]);
    await t.svc.run(NOON);
    await t.say({ text: 'ok' });
    expect(t.inbox.answerQuestions).not.toHaveBeenCalled();
    await t.say({ pressed: 'n:bbbb', messageId: 101 });
    await t.say({ pressed: 'a:bbbb', messageId: 101 });
    expect(t.inbox.answerQuestions).not.toHaveBeenCalled();
    await t.say({ text: 'Three years of Kafka' });
    await t.say({ pressed: 'a:bbbb', messageId: 102 });
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { bbbb: 'Three years of Kafka' });
  });

  it('a skipped question is not asked again and can still be answered by replying', async () => {
    await t.svc.run(NOON);
    await t.say({ pressed: 's:aaaa', messageId: 100 });
    expect(t.telegram.sendWithButtons.mock.calls[1][1]).toContain('Question bbbb?');
    await t.say({ text: 'yes', replyTo: 100 });
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { aaaa: 'Yes' });
  });

  it('a private answer does not stay in the chat', async () => {
    t.setOpen([group('pppp', { personal: true, fieldType: 'text', options: undefined })]);
    await t.svc.run(NOON);
    await t.say({ text: 'they/them', replyTo: 100 });
    expect(t.telegram.deleteMessage).toHaveBeenCalledWith('7', 900);
    expect(JSON.stringify(t.telegram.editMessage.mock.calls)).not.toContain('they/them');
    expect(JSON.stringify(t.rows)).not.toContain('they/them');
  });

  it('closes a question answered in the Inbox, and stays quiet in quiet hours', async () => {
    await t.svc.run(NOON);
    t.setOpen([]);
    await t.svc.run(NOON);
    expect(t.rows[0].state).toBe('closed');
    const quiet = build([group('aaaa')], { quietStart: 11, quietEnd: 14 });
    expect(await quiet.svc.run(NOON)).toBe(0);
  });

  it('keeps the question open when the answer is refused, and leaves files and optional questions to the Inbox', async () => {
    t.inbox.answerQuestions.mockRejectedValueOnce(new BadRequestException('no'));
    await t.svc.run(NOON);
    await t.say({ pressed: 'q:aaaa:1', messageId: 100 });
    expect(t.rows[0].state).toBe('waiting');
    const none = build([group('ffff', { fieldType: 'file', options: undefined }), group('oooo', { required: false })]);
    expect(await none.svc.run(NOON)).toBe(0);
  });

  it('a long list is narrowed by typing', async () => {
    const countries = ['India', 'Indonesia', 'Ireland', 'Germany', ...Array.from({ length: 30 }, (_, i) => `Country ${i}`)];
    t.setOpen([group('cccc', { options: countries })]);
    await t.svc.run(NOON);
    expect(buttonsOf(t.telegram.sendWithButtons.mock.calls[0])).toHaveLength(1);
    await t.say({ text: 'ind' });
    expect(buttonsOf(t.telegram.sendWithButtons.mock.calls[1]).map((b: any) => b.text)).toEqual(['India', 'Indonesia', 'Skip for now']);
    await t.say({ text: 'germany' });
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { cccc: 'Germany' });
  });
});

describe('codes on Telegram', () => {
  it('takes the code for the form that waits, removes it from the chat, and gives it out once', async () => {
    const t = build([group('aaaa')]);
    await t.svc.run(NOON);
    expect(await t.codes.ask('u1', 'app1', 'Engineer at Acme')).toBe(true);
    await t.say({ text: 'AbCd1234' });
    expect(t.inbox.answerQuestions).not.toHaveBeenCalled();
    expect(t.telegram.deleteMessage).toHaveBeenCalledWith('7', 900);
    expect(JSON.stringify(t.rows)).not.toContain('AbCd1234');
    expect(await t.codes.take('app1')).toBe('AbCd1234');
    expect(await t.codes.take('app1')).toBeNull();
  });
  it('an ordinary word is not a code, and nothing is taken once the form stopped waiting', async () => {
    const t = build([]);
    await t.codes.ask('u1', 'app1', 'Engineer at Acme');
    await t.say({ text: 'hello' });
    expect(await t.codes.take('app1')).toBeNull();
    await t.codes.close('u1', 'app1', 'Over');
    await t.say({ text: 'AbCd1234' });
    expect(await t.codes.take('app1')).toBeNull();
  });
  it('asks which form when two wait', async () => {
    const t = build([]);
    await t.codes.ask('u1', 'app1', 'A');
    await t.codes.ask('u1', 'app2', 'B');
    await t.say({ text: '123456' });
    expect(await t.codes.take('app1')).toBeNull();
    await t.say({ text: '123456', replyTo: 101 });
    expect(await t.codes.take('app2')).toBe('123456');
  });
});

describe('question text', () => {
  it('numbers long options and lists them in the text', () => {
    const { text, buttons } = questionMessage(group('aaaa', { options: ['Yes, I consent to the recording of my interview', 'No'] }) as any, 1);
    expect(text).toContain('1. Yes, I consent to the recording of my interview');
    expect(buttons[0].map((b) => b.text)).toEqual(['1', '2']);
  });
  it('matches the exact choice before longer ones', () => {
    expect(matchTyped('niger', ['Nigeria', 'Niger'])).toEqual([1]);
    expect(matchTyped('zz', ['Nigeria', 'Niger'])).toEqual([]);
  });
});

describe('questions with several choices or a draft', () => {
  const press = (data: string) => ({ pressed: data, messageId: 100 });
  it('ticks choices in place and saves them together', async () => {
    const t = build([group('g', { multiple: true, max: 2, options: ['Go', 'Java', 'Ruby'] })]);
    await t.svc.run(new Date());
    await t.say(press('m:g:1'));
    expect(t.telegram.editMessage.mock.calls.at(-1)[3][0][0].text).toBe('✓ Go');
    t.telegram.editMessage.mockClear();
    await t.say(press('m:g:7')); // a third one is over the limit
    expect(t.telegram.editMessage).not.toHaveBeenCalled();
    await t.say(press('k:g:5'));
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { g: 'Go\nRuby' });
  });
  it('uses the draft when the user presses it', async () => {
    const t = build([group('g', { fieldType: 'textarea', options: undefined, draft: 'I built it in Go.' })]);
    await t.svc.run(new Date());
    expect(t.telegram.sendWithButtons.mock.calls[0][1]).toContain('I built it in Go.');
    await t.say(press('d:g'));
    expect(t.inbox.answerQuestions).toHaveBeenCalledWith('u1', { g: 'I built it in Go.' });
  });
});

describe('CAPTCHAs on Telegram', () => {
  const item = (id: string) => ({ id, status: 'open', applicationId: `app-${id}`, application: { job: { title: 'Engineer', url: `https://jobs.lever.co/acme/${id}`, company: { name: 'Acme' } } } });

  it('sends each form once, with its link, a few at a time', async () => {
    const t = build([]);
    t.items.push(...['a', 'b', 'c', 'd'].map(item));
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(3);
    const buttons = buttonsOf(t.telegram.sendWithButtons.mock.calls[0]);
    expect(buttons[0]).toEqual({ text: 'Open the form', url: 'https://jobs.lever.co/acme/a' });
    await t.svc.run(NOON);
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(4);
  });

  it('waits for quiet hours to end', async () => {
    const t = build([], { quietStart: 11, quietEnd: 13 });
    t.items.push(item('a'));
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons).not.toHaveBeenCalled();
  });

  it('records what became of it, once', async () => {
    const t = build([]);
    t.items.push(item('a'), item('b'));
    await t.svc.run(NOON);
    await t.say({ pressed: 'cs:a', messageId: 100 });
    await t.say({ pressed: 'cs:a', messageId: 100 });
    await t.say({ pressed: 'cx:b', messageId: 101 });
    expect(t.applications.updateStatus.mock.calls).toEqual([['u1', 'app-a', 'submitted']]);
    expect(t.prisma.application.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'app-b', userId: 'u1', status: 'needs_input' }, data: expect.objectContaining({ status: 'skipped' }) }));
    expect(t.items.map((i) => i.status)).toEqual(['dismissed', 'dismissed']);
  });

  it('keeps it open while a run is working on the application', async () => {
    const t = build([]);
    t.items.push(item('a'));
    await t.svc.run(NOON);
    t.applications.updateStatus.mockRejectedValueOnce(new ConflictException());
    await t.say({ pressed: 'cs:a', messageId: 100 });
    expect(t.items[0].status).toBe('open');
  });

  it('says so in the chat when it was settled elsewhere', async () => {
    const t = build([]);
    t.items.push(item('a'));
    await t.svc.run(NOON);
    t.items[0].status = 'dismissed';
    await t.svc.run(NOON);
    expect(t.telegram.editMessage).toHaveBeenCalledWith('7', 100, expect.stringContaining('settled'));
  });
});
