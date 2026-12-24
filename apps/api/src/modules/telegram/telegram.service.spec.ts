import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelegramService } from './telegram.service';

const bots: any[] = [];
let getMe: any;
class Bot {
  handlers: Record<string, (x: any) => void> = {};
  constructor(public token: string, public polling: boolean) { bots.push(this); }
  getMe = () => getMe();
  on(e: string, f: any) { this.handlers[e] = f; }
  onText() {}
  isPolling() { return this.polling; }
  async stopPolling() { this.polling = false; }
}

class TestService extends TelegramService {
  protected createBot(token: string, polling: boolean): any { return new Bot(token, polling); }
}

const TOKEN = `123456789:${'A'.repeat(35)}`;
const build = (o: { env?: Record<string, string>; role?: string; users?: number } = {}) => {
  const rows = new Map<string, any>();
  const prisma: any = {
    user: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => ({ role: o.role ?? 'user' })), count: vi.fn(async () => o.users ?? 1) },
    appSecret: { findUnique: vi.fn(async ({ where }: any) => rows.get(where.key) ?? null), upsert: vi.fn(async ({ create }: any) => { rows.set(create.key, create); }) },
  };
  const encryption: any = { encrypt: (s: string) => `v1:${Buffer.from(s).toString('hex')}`, decrypt: (s: string) => Buffer.from(s.slice(3), 'hex').toString() };
  const svc = () => new TestService({ get: (k: string) => o.env?.[k] } as any, prisma, {} as any, encryption);
  return { svc: svc(), again: svc, prisma, rows };
};

describe('TelegramService set-up', () => {
  beforeEach(() => { bots.length = 0; getMe = async () => ({ username: 'my_jobs_bot' }); });
  afterEach(() => vi.unstubAllEnvs());

  it('checks the token, saves it encrypted, starts at once and again after a restart', async () => {
    const t = build();
    expect(await t.svc.setToken(` ${TOKEN} `)).toEqual({ botUsername: 'my_jobs_bot' });
    expect(t.svc.isEnabled()).toBe(true);
    expect([...t.rows.values()][0].value).not.toContain(TOKEN);
    const next = t.again();
    await next.onModuleInit();
    expect(next.getBotUsername()).toBe('my_jobs_bot');
    await next.onModuleDestroy();
    await t.svc.onModuleDestroy();
  });
  it('explains a wrong token and an unreachable Telegram, without saving', async () => {
    const t = build();
    await expect(t.svc.setToken('hello')).rejects.toThrow('doesn’t look like a bot token');
    getMe = async () => { throw Object.assign(new Error('401'), { response: { statusCode: 401 } }); };
    await expect(t.svc.setToken(TOKEN)).rejects.toThrow('didn’t accept');
    getMe = async () => { throw new Error('ENOTFOUND'); };
    await expect(t.svc.setToken(TOKEN)).rejects.toThrow('couldn’t reach Telegram');
    expect(t.rows.size).toBe(0);
    expect(t.svc.isEnabled()).toBe(false);
  });
  it('only the owner of an install may set the bot', async () => {
    expect(await build().svc.canSetUp('u1')).toBe(true);
    expect(await build({ users: 2 }).svc.canSetUp('u1')).toBe(false);
    expect(await build({ users: 2, role: 'admin' }).svc.canSetUp('u1')).toBe(true);
    expect(await build({ env: { TELEGRAM_BOT_TOKEN: TOKEN }, role: 'admin' }).svc.canSetUp('u1')).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(await build().svc.canSetUp('u1')).toBe(false);
  });
  it('notices when another program holds the bot', async () => {
    const t = build();
    await t.svc.setToken(TOKEN);
    bots.at(-1).handlers.polling_error({ response: { statusCode: 409 } });
    expect(t.svc.isUsedElsewhere()).toBe(true);
    await t.svc.onModuleDestroy();
  });
});
