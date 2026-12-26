import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from './notifications.service';
import { NotificationDigestService, buildDigest } from './digest.service';
import { NotificationsController } from './notifications.controller';
import { EmailChannel } from './channels/email.channel';
import { TelegramChannel } from './channels/telegram.channel';
import { isQuietHour, localHour } from './quiet-hours';
import { escapeHtml } from './notification.types';

const USER = { id: 'u1', email: 'a@b.c', telegramChatId: '123' };
const n = { kind: 'applied' as const, title: 'Applied to Acme' };

function setup(over: { settings?: any; user?: any; tz?: string | null; channels?: any[] } = {}) {
  const settings = { userId: 'u1', inApp: true, email: true, telegram: true, digest: 'instant', quietStart: null, quietEnd: null, ...over.settings };
  const prisma: any = {
    notificationSettings: { upsert: vi.fn().mockResolvedValue(settings), findMany: vi.fn() },
    notification: { create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'n1', ...data })), findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    user: { findUnique: vi.fn().mockResolvedValue(over.user === undefined ? USER : over.user) },
    autopilotSettings: { findUnique: vi.fn().mockResolvedValue(over.tz === null ? null : { timezone: over.tz ?? 'UTC' }) },
  };
  const events = { sendToUser: vi.fn() };
  const mk = (id: string) => ({ id, isEnabled: vi.fn().mockReturnValue(true), canReach: vi.fn().mockReturnValue(true), send: vi.fn().mockResolvedValue(undefined) });
  const channels = over.channels ?? [mk('email'), mk('telegram')];
  const svc = new NotificationsService(prisma, events as any, channels as any);
  return { svc, prisma, events, channels: channels as any[] };
}

describe('NotificationsService.notify', () => {
  it('writes feed row, pushes websocket, fans out', async () => {
    const { svc, prisma, events, channels } = setup();
    await svc.notify('u1', n);
    expect(prisma.notification.create).toHaveBeenCalled();
    expect(events.sendToUser).toHaveBeenCalledWith('u1', 'notification:new', expect.objectContaining({ title: n.title }));
    expect(channels[0].send).toHaveBeenCalled();
    expect(channels[1].send).toHaveBeenCalled();
  });

  it('says of a job abroad what is known about a visa, and nothing of one at home', async () => {
    const { svc, prisma, channels } = setup();
    const job = { location: 'Berlin, Germany', countries: ['germany'], sponsorship: null, sponsorshipQuote: null, remote: false, company: { sponsorRecords: null } };
    prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    prisma.application = { findFirst: vi.fn(async () => ({ job })) };
    await svc.notify('u1', { ...n, body: 'Engineer at Acme', applicationId: 'a1' });
    expect(prisma.application.findFirst.mock.calls[0][0].where).toEqual({ id: 'a1', userId: 'u1' });
    expect(channels[1].send.mock.calls[0][1].body).toBe('Engineer at Acme\nBerlin, Germany: visa sponsorship not stated');
    prisma.application.findFirst.mockResolvedValue({ job: { ...job, location: 'Pune', countries: ['india'] } });
    await svc.notify('u1', { ...n, body: 'Engineer at Acme', applicationId: 'a2' });
    expect(channels[1].send.mock.calls[1][1].body).toBe('Engineer at Acme');
  });

  it('respects per-channel settings', async () => {
    const { svc, channels } = setup({ settings: { email: false } });
    await svc.notify('u1', n);
    expect(channels[0].send).not.toHaveBeenCalled();
    expect(channels[1].send).toHaveBeenCalled();
  });

  it('skips channels that cannot reach the user or are disabled', async () => {
    const { svc, channels } = setup();
    channels[1].canReach.mockReturnValue(false);
    channels[0].isEnabled.mockReturnValue(false);
    await svc.notify('u1', n);
    expect(channels[0].send).not.toHaveBeenCalled();
    expect(channels[1].send).not.toHaveBeenCalled();
  });

  it('suppresses external sends for daily digest users but keeps the feed row', async () => {
    const { svc, prisma, channels } = setup({ settings: { digest: 'daily' } });
    await svc.notify('u1', n);
    expect(prisma.notification.create).toHaveBeenCalled();
    expect(channels[0].send).not.toHaveBeenCalled();
  });

  it('honours quiet hours in the user timezone (overnight window)', async () => {
    // 03:00 UTC = 23:00 in New York (EDT, UTC-4) on this date -> inside 22..7
    const now = new Date('2026-06-15T03:00:00Z');
    const quiet = setup({ settings: { quietStart: 22, quietEnd: 7 }, tz: 'America/New_York' });
    await quiet.svc.notify('u1', n, now);
    expect(quiet.channels[0].send).not.toHaveBeenCalled();
    // 17:00 UTC = 13:00 NY -> outside
    const open = setup({ settings: { quietStart: 22, quietEnd: 7 }, tz: 'America/New_York' });
    await open.svc.notify('u1', n, new Date('2026-06-15T17:00:00Z'));
    expect(open.channels[0].send).toHaveBeenCalled();
  });

  it('falls back to UTC without autopilot settings', async () => {
    const { svc, channels } = setup({ settings: { quietStart: 1, quietEnd: 5 }, tz: null });
    await svc.notify('u1', n, new Date('2026-06-15T03:00:00Z'));
    expect(channels[0].send).not.toHaveBeenCalled();
  });

  it('urgent bypasses quiet hours', async () => {
    const { svc, channels } = setup({ settings: { quietStart: 1, quietEnd: 5 } });
    await svc.notify('u1', { ...n, urgent: true }, new Date('2026-06-15T03:00:00Z'));
    expect(channels[0].send).toHaveBeenCalled();
  });

  it('isolates channel failures', async () => {
    const { svc, channels } = setup();
    channels[0].send.mockRejectedValue(new Error('smtp down'));
    await expect(svc.notify('u1', n)).resolves.toBeUndefined();
    expect(channels[1].send).toHaveBeenCalled();
  });

  it('never throws when the DB write fails', async () => {
    const { svc, prisma } = setup();
    prisma.notification.create.mockRejectedValue(new Error('db'));
    await expect(svc.notify('u1', n)).resolves.toBeUndefined();
  });
});

describe('channels', () => {
  it('email is disabled without SMTP_HOST', () => {
    const prev = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    expect(new EmailChannel().isEnabled()).toBe(false);
    process.env.SMTP_HOST = 'smtp.x';
    expect(new EmailChannel().isEnabled()).toBe(true);
    if (prev === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = prev;
  });

  it('escapes scraped text in email html and strips subject newlines', () => {
    const r = EmailChannel.render({ kind: 'info', title: '<script>x</script>\nBcc: evil', body: 'a & <b>', link: 'javascript:alert(1)' });
    expect(r.html).not.toContain('<script>');
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.html).toContain('a &amp; &lt;b&gt;');
    expect(r.html).not.toContain('javascript:');
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(escapeHtml(`"'`)).toBe('&quot;&#39;');
  });

  it('telegram needs a chat id and escapes markdown', async () => {
    const tg = { sendToChat: vi.fn(), isEnabled: vi.fn().mockReturnValue(false) };
    const ch = new TelegramChannel(tg as any);
    expect(ch.isEnabled()).toBe(false);
    expect(ch.canReach({ ...USER, telegramChatId: null })).toBe(false);
    await ch.send(USER, { kind: 'info', title: 'a_b*c' });
    expect(tg.sendToChat).toHaveBeenCalledWith(USER.telegramChatId, expect.stringContaining('a\\_b\\*c'), { markdown: true });
  });
});

describe('quiet hours helpers', () => {
  it('handles same-day, overnight and disabled windows', () => {
    expect(isQuietHour(3, 1, 5)).toBe(true);
    expect(isQuietHour(5, 1, 5)).toBe(false);
    expect(isQuietHour(23, 22, 7)).toBe(true);
    expect(isQuietHour(6, 22, 7)).toBe(true);
    expect(isQuietHour(12, 22, 7)).toBe(false);
    expect(isQuietHour(3, null, 5)).toBe(false);
  });
  it('localHour respects zones and bad zones', () => {
    expect(localHour(new Date('2026-06-15T18:00:00Z'), 'UTC')).toBe(18);
    expect(localHour(new Date('2026-06-15T18:00:00Z'), 'Asia/Kolkata')).toBe(23);
    expect(localHour(new Date('2026-06-15T18:00:00Z'), 'Nope/Zone')).toBe(18);
  });
});

describe('daily digest', () => {
  function digestSetup(rows: any[], tz = 'UTC') {
    const { svc, prisma, channels } = setup();
    const store = new Map<string, string>();
    prisma.notificationSettings.findMany.mockResolvedValue([{ userId: 'u1', email: true, telegram: false, user: USER }]);
    prisma.notification.findMany.mockResolvedValue(rows);
    prisma.autopilotSettings.findUnique.mockResolvedValue({ timezone: tz });
    const ephemeral: any = { get: vi.fn(async (k) => store.get(k) ?? null), set: vi.fn(async (k, v) => void store.set(k, v)), acquireLock: vi.fn() };
    return { d: new NotificationDigestService(prisma, ephemeral, svc), channels, prisma };
  }
  const rows = [{ kind: 'applied', title: 'A' }, { kind: 'failed', title: 'B' }];

  it('sends at local 18:00 only, once', async () => {
    const { d, channels } = digestSetup(rows);
    expect(await d.run(new Date('2026-06-15T17:00:00Z'))).toBe(0);
    expect(await d.run(new Date('2026-06-15T18:05:00Z'))).toBe(1);
    expect(await d.run(new Date('2026-06-15T18:10:00Z'))).toBe(0);
    expect(channels[0].send).toHaveBeenCalledTimes(1);
    expect(channels[1].send).not.toHaveBeenCalled();
  });

  it('uses user timezone and skips when nothing unread', async () => {
    const tzd = digestSetup(rows, 'Asia/Kolkata');
    expect(await tzd.d.run(new Date('2026-06-15T12:30:00Z'))).toBe(1); // 18:00 IST
    const empty = digestSetup([]);
    expect(await empty.d.run(new Date('2026-06-15T18:00:00Z'))).toBe(0);
  });

  it('selects unread non-digest from last 24h', async () => {
    const { d, prisma } = digestSetup(rows);
    const now = new Date('2026-06-15T18:00:00Z');
    await d.run(now);
    const where = prisma.notification.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'u1', readAt: null, kind: { not: 'digest' } });
    expect(where.createdAt.gte).toEqual(new Date('2026-06-14T18:00:00Z'));
  });

  it('buildDigest counts kinds and caps titles at 10', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ kind: i < 8 ? 'applied' : 'failed', title: `T${i}` }));
    const r = buildDigest(many);
    expect(r.body).toContain('8 applied, 4 failed');
    expect(r.body).toContain('T9');
    expect(r.body).not.toContain('T10');
    expect(r.body).toContain('2 more');
  });
});

describe('controller ownership', () => {
  let prisma: any, c: NotificationsController, svc: NotificationsService;
  beforeEach(() => {
    ({ svc, prisma } = setup());
    c = new NotificationsController(svc, {} as any);
  });

  it('lists only own, newest first, with cursor pagination', async () => {
    prisma.notification.findMany.mockResolvedValue([{ id: '3' }, { id: '2' }, { id: '1' }]);
    const r = await c.list('u1', 'c0', '2');
    const arg = prisma.notification.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ userId: 'u1' });
    expect(arg.orderBy[0]).toEqual({ createdAt: 'desc' });
    expect(arg.cursor).toEqual({ id: 'c0' });
    expect(r).toEqual({ items: [{ id: '3' }, { id: '2' }], nextCursor: '2' });
  });

  it('mark-read scopes by userId for ids and all', async () => {
    prisma.notification.updateMany.mockResolvedValue({ count: 2 });
    await c.read('u1', { ids: ['x'] });
    expect(prisma.notification.updateMany.mock.calls[0][0].where).toMatchObject({ userId: 'u1', id: { in: ['x'] } });
    await c.read('u1', { all: true });
    expect(prisma.notification.updateMany.mock.calls[1][0].where).toEqual({ userId: 'u1', readAt: null });
    expect(await c.read('u1', {})).toEqual({ updated: 0 });
  });

  it('unread-count and settings are per user', async () => {
    prisma.notification.count.mockResolvedValue(4);
    expect(await c.unread('u9')).toEqual({ count: 4 });
    expect(prisma.notification.count).toHaveBeenCalledWith({ where: { userId: 'u9', readAt: null } });
    await c.updateSettings('u9', { email: true, quietStart: null });
    expect(prisma.notificationSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u9' }, update: { email: true, quietStart: null } }));
  });
});
