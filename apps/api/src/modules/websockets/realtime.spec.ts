import { describe, expect, it, vi } from 'vitest';
import { realtimeMode, redisSettings } from './realtime';
import { EventsGateway } from './events.gateway';

const emitFn = vi.fn();
const disconnectFn = vi.fn();
const toFn = vi.fn(() => ({ emit: emitFn }));
const inFn = vi.fn(() => ({ disconnectSockets: disconnectFn }));
// A plain function, not an arrow: the code calls `new Emitter()`.
vi.mock('@socket.io/redis-emitter', () => ({ Emitter: vi.fn(function () { return { to: toFn, in: inFn }; }) }));
vi.mock('./realtime', async (orig) => {
  const actual = await orig<typeof import('./realtime')>();
  return { ...actual, createRealtimeRedis: vi.fn(() => ({ disconnect: vi.fn() })) };
});

describe('realtimeMode', () => {
  it('uses the socket.io server in api and all, the redis emitter in worker', () => {
    expect(realtimeMode('api')).toBe('server');
    expect(realtimeMode('all')).toBe('server');
    expect(realtimeMode('worker')).toBe('emitter');
  });

  it('reads redis settings from config', () => {
    const cfg: Record<string, unknown> = { REDIS_HOST: 'r', REDIS_PORT: '6380', REDIS_PASSWORD: '' };
    expect(redisSettings((k, d) => cfg[k] ?? d)).toEqual({ host: 'r', port: 6380, password: undefined });
  });
});

describe('EventsGateway.sendToUser routing', () => {
  const config = { get: (k: string, d?: unknown) => d };

  it('worker role publishes through the emitter to the user room', () => {
    const gw = new EventsGateway({} as any, config as any, {} as any);
    gw.role = 'worker';
    gw.sendToUser('u1', 'applicationUpdated', { id: 'a' });
    expect(toFn).toHaveBeenCalledWith('user:u1');
    expect(emitFn).toHaveBeenCalledWith('applicationUpdated', { id: 'a' });
  });

  it('api role emits on the local socket.io server', () => {
    const gw = new EventsGateway({} as any, config as any, {} as any);
    gw.role = 'api';
    const emit = vi.fn();
    const to = vi.fn(() => ({ emit }));
    gw.server = { to } as any;
    toFn.mockClear();
    gw.sendToUser('u2', 'x', 1);
    expect(to).toHaveBeenCalledWith('user:u2');
    expect(emit).toHaveBeenCalledWith('x', 1);
    expect(toFn).not.toHaveBeenCalled();
  });
});

describe('EventsGateway suspension', () => {
  const config = { get: (k: string, d?: unknown) => d };
  const mkClient = () => ({
    id: 's1',
    data: {} as Record<string, unknown>,
    handshake: { auth: { token: 'tok' }, headers: {} },
    join: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  });
  const mk = (user: { suspendedAt: Date | null } | null) => {
    const jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 'user-1234567' }) };
    const prisma = { user: { findUnique: vi.fn().mockResolvedValue(user) } };
    return new EventsGateway(jwt as any, config as any, prisma as any);
  };

  it('rejects sockets for suspended users without joining their room', async () => {
    const client = mkClient();
    await mk({ suspendedAt: new Date() }).handleConnection(client as any);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('rejects sockets for unknown users', async () => {
    const client = mkClient();
    await mk(null).handleConnection(client as any);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('admits active users', async () => {
    const client = mkClient();
    await mk({ suspendedAt: null }).handleConnection(client as any);
    expect(client.join).toHaveBeenCalledWith('user:user-1234567');
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('disconnectUser closes the room on the local server (api) or through the emitter (worker)', () => {
    const gw = mk(null);
    gw.role = 'api';
    const dc = vi.fn();
    const inRoom = vi.fn(() => ({ disconnectSockets: dc }));
    gw.server = { in: inRoom } as any;
    gw.disconnectUser('u9');
    expect(inRoom).toHaveBeenCalledWith('user:u9');
    expect(dc).toHaveBeenCalledWith(true);

    const w = mk(null);
    w.role = 'worker';
    w.disconnectUser('u9');
    expect(inFn).toHaveBeenCalledWith('user:u9');
    expect(disconnectFn).toHaveBeenCalledWith(true);
  });
});
