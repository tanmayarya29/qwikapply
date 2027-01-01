import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { matchTyped, questionMessage } from './question-message';
import { TelegramCaptchaRoundService } from './telegram-captcha-round.service';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramCodesService } from './telegram-codes.service';
import { TelegramPicturesService } from './telegram-pictures.service';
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
      findUnique: vi.fn(async () => ({ telegramChatId: '7', notificationSettings: { telegram: true, ...settings }, autopilotSettings: { timezone: 'Asia/Kolkata' } })),
    },
    telegramMessage: {
      findMany: vi.fn(async ({ where }: any) => rows.filter((r) => match(r, where))),
      findUnique: vi.fn(async ({ where }: any) => rows.find((r) => match(r, where.userId_kind_ref)) ?? null),
      update: vi.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
      updateMany: vi.fn(async ({ where, data }: any) => rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data))),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const hit = rows.find((r) => match(r, where.userId_kind_ref));
        if (hit) return Object.assign(hit, update);
        rows.push({ id: `r${rows.length}`, state: 'waiting', updatedAt: new Date(NOON), ...create });
      }),
    },
  };
  const items: any[] = [];
  prisma.inboxItem = {
    findMany: vi.fn(async () => items.filter((i) => i.status === 'open')),
    findFirst: vi.fn(async ({ where }: any) => items.find((i) => i.id === where.id && i.status === where.status) ?? null),
    updateMany: vi.fn(async ({ where, data }: any) => items.filter((i) => i.id === where.id).forEach((i) => Object.assign(i, data))),
  };
  const status: Record<string, string> = {};
  prisma.application = {
    updateMany: vi.fn(async () => ({ count: 1 })),
    findUnique: vi.fn(async ({ where }: any) => ({ status: status[where.id], inboxItems: items.filter((i) => i.applicationId === where.id && i.status === 'open') })),
  };
  prisma.autopilotSettings = { findUnique: vi.fn(async () => ({ excludeCompanies: ['Keepout'] })) };
  prisma.applicationTimeline = { create: vi.fn(async () => undefined) };
  const applications: any = { updateStatus: vi.fn(async () => undefined), enqueueApply: vi.fn(async () => ({})) };
  const ephemeral: any = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => { store.set(k, v); },
    del: async (k: string) => { store.delete(k); },
    consume: async (k: string) => { const v = store.get(k) ?? null; store.delete(k); return v; },
    acquireLock: async (k: string) => !store.has(k) && !!store.set(k, '1'),
    releaseLock: async (k: string) => { store.delete(k); },
  };
  const telegram: any = {
    onReply: (h: any) => { handler = h; },
    isEnabled: () => true,
    isUsedElsewhere: () => false,
    sendWithButtons: vi.fn(async (_chatId: string, _text: string, _buttons?: any) => nextId++),
    sendPicture: vi.fn(async () => nextId++),
    editButtons: vi.fn(async () => undefined),
    editMessage: vi.fn(async () => undefined),
    deleteMessage: vi.fn(async () => undefined),
  };
  let open = groups;
  const inbox: any = {
    questions: vi.fn(async () => open),
    answerQuestions: vi.fn(async (_u: string, given: any) => { open = open.filter((g) => given[g.id] === undefined); return { saved: 1, resolvedApplicationIds: ['a1', 'a2'] }; }),
  };
  const limits: any = { checkRate: vi.fn(async () => ({ allowed: true, nextAllowedAt: null })) };
  const codes = new TelegramCodesService(prisma, telegram, ephemeral);
  const pictures = new TelegramPicturesService(prisma, telegram, ephemeral);
  const captchas = new TelegramCaptchasService(prisma, telegram, applications, limits);
  const round = new TelegramCaptchaRoundService(prisma, telegram, captchas, pictures, ephemeral);
  const svc = new TelegramQuestionsService(prisma, inbox, telegram, codes, captchas, round, pictures, ephemeral);
  svc.onModuleInit();
  const say = (r: any) => handler({ userId: 'u1', chatId: '7', messageId: 900, ...r });
  return { round, status, items, applications, limits, pictures, svc, codes, say, rows, telegram, inbox, prisma, store, setOpen: (g: any[]) => { open = g; } };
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

  it('offers another try for each form once, a few at a time', async () => {
    const t = build([]);
    t.items.push(...['a', 'b', 'c', 'd'].map(item));
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(3);
    const buttons = buttonsOf(t.telegram.sendWithButtons.mock.calls[0]);
    expect(buttons.slice(0, 2)).toEqual([{ text: 'Try again', data: 'ca:a' }, { text: 'Open the form', url: 'https://jobs.lever.co/acme/a' }]);
    await t.svc.run(NOON);
    await t.svc.run(NOON);
    const sent = t.telegram.sendWithButtons.mock.calls;
    expect(sent.filter((c: any) => c[1].includes('Engineer at Acme'))).toHaveLength(4);
    // Then one button for all of them.
    expect(sent).toHaveLength(5);
    expect(sent[4][1]).toContain('4 applications wait');
    await t.svc.run(NOON);
    expect(sent).toHaveLength(5);
  });

  it('warns when an earlier Submit was never confirmed', async () => {
    const t = build([]);
    const a: any = item('a');
    a.application.timeline = [{ id: 't' }];
    t.items.push(a);
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons.mock.calls[0][1]).toContain('could send it twice');
  });

  it('opens the form again when asked, and says why it closed', async () => {
    const t = build([]);
    t.items.push({ ...item('a'), payload: { why: 'timed_out' } }, { ...item('b'), payload: { why: 'no_picture' } });
    await t.svc.run(NOON);
    expect(t.telegram.sendWithButtons.mock.calls[0][1]).toContain('Time ran out');
    expect(buttonsOf(t.telegram.sendWithButtons.mock.calls[1])[0].text).toBe('Open the form');
    await t.say({ pressed: 'ca:a', messageId: 100 });
    expect(t.applications.enqueueApply).toHaveBeenCalledWith('app-a', 'u1', { userInitiated: true });
    expect(t.items[0].status).toBe('dismissed');
  });

  it('says when to press again instead of opening a form the daily limit would stop', async () => {
    const t = build([]);
    t.items.push(item('a'));
    await t.svc.run(NOON);
    t.limits.checkRate.mockResolvedValueOnce({ allowed: false, nextAllowedAt: new Date(Date.now() + 5 * 3_600_000 - 1_000) });
    await t.say({ pressed: 'ca:a', messageId: 100 });
    expect(t.applications.enqueueApply).not.toHaveBeenCalled();
    expect(t.telegram.sendWithButtons.mock.calls.at(-1)[1]).toContain('Press Try again in 5 hours');
    expect(t.items[0].status).toBe('open');
    await t.say({ pressed: 'ca:a', messageId: 100 });
    expect(t.applications.enqueueApply).toHaveBeenCalled();
  });

  it('sends the older link messages again with the new buttons', async () => {
    const t = build([]);
    t.items.push(item('a'));
    t.rows.push({ id: 'old', userId: 'u1', kind: 'captcha', ref: 'a', messageId: 55, state: 'resend' });
    await t.svc.run(NOON);
    await t.svc.run(NOON);
    expect(t.telegram.deleteMessage.mock.calls).toEqual([['7', 55]]);
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(1);
    expect(t.rows[0].state).toBe('waiting');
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

describe('all waiting CAPTCHAs in one go', () => {
  const item = (id: string, over: any = {}) => ({
    id, status: 'open', applicationId: `app-${id}`, payload: { why: over.why ?? 'busy' },
    application: { timeline: over.timeline ?? [], job: { title: `Job ${id}`, platform: 'lever', url: `https://jobs.lever.co/acme/${id}`, company: { name: over.company ?? 'Acme', atsBoardToken: 'acme' } } },
  });
  const opened = (t: any) => t.applications.enqueueApply.mock.calls.map((c: any) => c[0]);
  const start = async (t: any) => { await t.say({ pressed: 'cg:start', messageId: 500 }); };

  it('opens the next form only when the one before is finished, and counts what was sent', async () => {
    const t = build([]);
    t.items.push(item('a'), item('b'));
    await start(t);
    expect(opened(t)).toEqual(['app-a']);
    t.status['app-a'] = 'applying';
    await t.round.tick();
    expect(opened(t)).toEqual(['app-a']);
    t.status['app-a'] = 'submitted';
    await t.round.tick();
    expect(opened(t)).toEqual(['app-a', 'app-b']);
    t.status['app-b'] = 'submitted';
    await t.round.tick();
    expect(t.telegram.sendWithButtons.mock.calls.at(-1)[1]).toContain('2 applications sent');
    await t.round.tick();
    expect(t.telegram.sendWithButtons).toHaveBeenCalledTimes(1);
  });

  it('stops once a check goes unanswered, and goes on after one left for later', async () => {
    const t = build([]);
    t.items.push(item('a'), item('b'), item('c'));
    await start(t);
    t.status['app-a'] = 'needs_input';
    t.items.push({ ...item('a', { why: 'stopped' }), id: 'a2' });
    await t.round.tick();
    expect(opened(t)).toEqual(['app-a', 'app-b']);
    t.status['app-b'] = 'needs_input';
    t.items.push({ ...item('b', { why: 'timed_out' }), id: 'b2' });
    await t.round.tick();
    await t.round.tick();
    expect(opened(t)).toEqual(['app-a', 'app-b']);
    const last = t.telegram.sendWithButtons.mock.calls.at(-1);
    expect(last[1]).toContain('wasn’t answered in time');
    expect(last[1]).toContain('3 applications still wait');
    expect(buttonsOf(last)).toEqual([{ text: 'Start', data: 'cg:start' }]);
  });

  it('leaves out forms that may have been sent, have no picture, or belong to a company kept out', async () => {
    const t = build([]);
    t.items.push(item('a', { timeline: [{ id: 't' }] }), item('b', { why: 'no_picture' }), item('c', { company: 'Keepout Inc.' }), item('d'));
    await start(t);
    expect(opened(t)).toEqual(['app-d']);
  });

  it('passes over a company at its limit, waits for another picture, and stops when asked', async () => {
    const t = build([]);
    t.items.push(item('a'), item('b'), item('c'));
    t.limits.checkRate.mockResolvedValueOnce({ allowed: false, nextAllowedAt: null });
    await start(t);
    expect(opened(t)).toEqual(['app-b']);
    t.status['app-b'] = 'submitted';
    t.store.set('captcha-live:u1', JSON.stringify({ applicationId: 'other' }));
    await t.round.tick();
    expect(opened(t)).toEqual(['app-b']);
    await t.say({ pressed: 'cg:stop', messageId: 500 });
    t.store.delete('captcha-live:u1');
    await t.round.tick();
    expect(opened(t)).toEqual(['app-b']);
    expect(t.telegram.sendWithButtons.mock.calls.at(-1)[1]).toContain('1 application sent');
  });
});

describe('CAPTCHA pictures on Telegram', () => {
  const CHAT = { chatId: '7', timezone: 'Asia/Kolkata' };
  const ask = { applicationId: 'app', label: 'Engineer at Acme', prompt: 'Select all squares with buses', kind: 'squares' as const, columns: 3, count: 9, picked: [], until: new Date('2026-12-25T06:32:00Z') };
  const png = Buffer.from('png');

  it('shows the picture with a button for each square and the time it closes', async () => {
    const t = build([]);
    await t.pictures.show('u1', CHAT, png, ask);
    const [chatId, sent, caption, rows] = t.telegram.sendPicture.mock.calls[0];
    expect([chatId, sent]).toEqual(['7', png]);
    expect(caption).toContain('Select all squares with buses');
    expect(caption).toContain('Answer by 12:02');
    expect(rows.slice(0, 3).map((r: any[]) => r.map((b) => b.text))).toEqual([['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']]);
  });

  it('passes on exactly what the user pressed, also when they press fast', async () => {
    const t = build([]);
    await t.pictures.show('u1', CHAT, png, ask);
    await Promise.all(['ct:1:4', 'ct:1:0', 'ct:1:8', 'ct:1:4'].map((pressed) => t.say({ pressed, messageId: 100 })));
    expect(await t.pictures.take('app')).toBeNull();
    await t.say({ pressed: 'cd:1', messageId: 100 });
    expect(await t.pictures.take('app')).toEqual({ do: 'answer', squares: [0, 8] });
    expect(await t.pictures.take('app')).toBeNull();
  });

  it('replaces the picture with a fresh one, and ignores presses on the old', async () => {
    const t = build([]);
    await t.pictures.show('u1', CHAT, png, ask);
    await t.pictures.show('u1', CHAT, png, { ...ask, note: 'The site wants one more.' });
    expect(t.telegram.deleteMessage).toHaveBeenCalledWith('7', 100);
    await t.say({ pressed: 'cd:1', messageId: 100 });
    expect(await t.pictures.take('app')).toBeNull();
  });

  it('takes a typed answer only for a check that asks for text', async () => {
    const t = build([]);
    await t.pictures.show('u1', CHAT, png, { ...ask, kind: 'text', columns: 0, count: 0 });
    await t.say({ text: 'x7 Kp' });
    expect(await t.pictures.take('app')).toEqual({ do: 'answer', text: 'x7 Kp' });
    await t.pictures.close('u1', '7');
    await t.say({ text: 'x7 Kp' });
    expect(await t.pictures.take('app')).toBeNull();
  });

  it('asks nobody in quiet hours or with Telegram switched off', async () => {
    const t = build([]);
    const user = (s: any) => t.prisma.user.findUnique.mockResolvedValueOnce({ telegramChatId: '7', notificationSettings: s, autopilotSettings: { timezone: 'Asia/Kolkata' } });
    user({ telegram: true, quietStart: null, quietEnd: null });
    expect(await t.pictures.chatOf('u1', NOON)).toEqual(CHAT);
    user({ telegram: true, quietStart: 11, quietEnd: 13 });
    expect(await t.pictures.chatOf('u1', NOON)).toBeNull();
    user({ telegram: false });
    expect(await t.pictures.chatOf('u1', NOON)).toBeNull();
  });
});
