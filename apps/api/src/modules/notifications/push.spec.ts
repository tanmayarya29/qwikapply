import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

vi.mock('web-push', () => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn() }));
import * as webpush from 'web-push';
import { PushChannel } from './channels/push.channel';
import { PushService } from './push.service';
import { PushSubscribeDto, UpdateNotificationSettingsDto } from './notifications.dto';

const USER = { id: 'u1', email: null, telegramChatId: null };
const n = { kind: 'needs_input' as const, title: 'Needs your input', body: 'Acme', link: '/inbox' };

function setup(subs: any[]) {
  const prisma: any = { pushSubscription: { findMany: vi.fn().mockResolvedValue(subs), deleteMany: vi.fn().mockResolvedValue({ count: 1 }), upsert: vi.fn() } };
  return { prisma, channel: new PushChannel(prisma) };
}
const sub = (id: string) => ({ id, userId: 'u1', endpoint: `https://push.example.test/${id}`, p256dh: 'p', auth: 'a' });

describe('PushChannel', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    vi.mocked(webpush.sendNotification).mockReset();
    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
  });
  afterEach(() => { process.env = { ...saved }; });

  it('is disabled without VAPID keys', () => {
    delete process.env.VAPID_PUBLIC_KEY;
    expect(setup([]).channel.isEnabled()).toBe(false);
  });

  it('sends the payload to every subscription', async () => {
    const { channel } = setup([sub('a'), sub('b')]);
    vi.mocked(webpush.sendNotification).mockResolvedValue({} as any);
    await channel.send(USER, n);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    const body = JSON.parse(vi.mocked(webpush.sendNotification).mock.calls[0][1] as string);
    expect(body).toMatchObject({ title: 'Needs your input', url: '/inbox' });
  });

  it('does nothing when the user has no subscriptions', async () => {
    const { channel } = setup([]);
    await channel.send(USER, n);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it('removes subscriptions that return 404 or 410, keeps others on other errors', async () => {
    const { channel, prisma } = setup([sub('gone'), sub('missing'), sub('flaky')]);
    vi.mocked(webpush.sendNotification).mockImplementation(async (s: any) => {
      if (s.endpoint.endsWith('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (s.endpoint.endsWith('missing')) throw Object.assign(new Error('NF'), { statusCode: 404 });
      throw Object.assign(new Error('boom'), { statusCode: 500 });
    });
    await channel.send(USER, n);
    const deleted = prisma.pushSubscription.deleteMany.mock.calls.map((c: any) => c[0].where.id).sort();
    expect(deleted).toEqual(['gone', 'missing']);
  });

  it('never links outside the app', () => {
    expect(JSON.parse(PushChannel.payload({ ...n, link: 'https://evil.test' })).url).toBe('/');
  });
});

describe('PushSubscribeDto', () => {
  const check = (o: unknown) => validate(plainToInstance(PushSubscribeDto, o), { whitelist: true, forbidNonWhitelisted: true });
  it('accepts a browser PushSubscription JSON', async () => {
    expect(await check({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', expirationTime: null, keys: { p256dh: 'BP', auth: 'xx' } })).toHaveLength(0);
  });
  it('rejects http endpoints, missing keys and empty key values', async () => {
    expect((await check({ endpoint: 'http://x.test/a', keys: { p256dh: 'a', auth: 'b' } })).length).toBeGreaterThan(0);
    expect((await check({ endpoint: 'https://x.test/a' })).length).toBeGreaterThan(0);
    expect((await check({ endpoint: 'https://x.test/a', keys: { p256dh: '', auth: 'b' } })).length).toBeGreaterThan(0);
  });
  it('settings DTO accepts a push toggle', async () => {
    expect(await validate(plainToInstance(UpdateNotificationSettingsDto, { push: true }))).toHaveLength(0);
    expect((await validate(plainToInstance(UpdateNotificationSettingsDto, { push: 'yes' }))).length).toBeGreaterThan(0);
  });
});

describe('PushService', () => {
  it('upserts by endpoint and unsubscribes only own rows', async () => {
    const { prisma } = setup([]);
    const svc = new PushService(prisma);
    await svc.subscribe('u1', { endpoint: 'https://x.test/a', keys: { p256dh: 'p', auth: 'a' } }, 'UA');
    expect(prisma.pushSubscription.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { endpoint: 'https://x.test/a' } }));
    await svc.unsubscribe('u1', 'https://x.test/a');
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', endpoint: 'https://x.test/a' } });
  });
});
