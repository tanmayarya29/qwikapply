import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LlmService, parseJsonLoose } from './llm.service';
import { LlmError, LlmProvider, LlmRequest, LlmResponse, RouteEntry } from './llm.types';

const A: RouteEntry = { provider: 'a', model: 'ma' };
const B: RouteEntry = { provider: 'b', model: 'mb' };

function resp(provider: string, model: string, text = 'ok'): LlmResponse {
  return {
    text, toolCalls: [], stopReason: 'end', usage: { inputTokens: 1, outputTokens: 2 },
    provider, model, assistantMessage: { role: 'assistant', parts: [{ type: 'text', text }] },
  };
}

function fakeProvider(id: string, fn: (req: LlmRequest, model: string, signal: AbortSignal) => Promise<LlmResponse>, configured = true) {
  return { id, isConfigured: () => configured, listModels: async () => [], generate: vi.fn(fn) } as unknown as LlmProvider & { generate: ReturnType<typeof vi.fn> };
}

function setup(providers: LlmProvider[], route: RouteEntry[] = [A, B], timeoutMs = 1000) {
  const kv = new Map<string, string>();
  const store = {
    get: vi.fn(async (k: string) => kv.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => { kv.set(k, v); }),
  };
  const usage: any[] = [];
  const prisma = { llmUsage: { create: vi.fn(async ({ data }: any) => { usage.push(data); return data; }) } };
  const config = {
    getRoute: vi.fn(async () => route),
    get: vi.fn(async () => ({ default: route, tasks: {}, anthropic: { serverFallback: false }, timeoutMs })),
  };
  const svc = new LlmService(providers, config as any, store as any, prisma as any);
  svc.sleep = vi.fn(async () => {});
  return { svc, store, usage, kv, config };
}

const base = (extra: Partial<LlmRequest> = {}): LlmRequest => ({
  task: 'qa_agent', system: 's', messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }], ...extra,
});

describe('LlmService routing', () => {
  it('uses req.route over config and skips unconfigured providers', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m), false);
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc } = setup([a, b]);
    const r = await svc.generate(base());
    expect(r.provider).toBe('b');
    expect(a.generate).not.toHaveBeenCalled();

    const b2 = fakeProvider('b', async (_r, m) => resp('b', m));
    const a2 = fakeProvider('a', async (_r, m) => resp('a', m));
    const s2 = setup([a2, b2]).svc;
    const r2 = await s2.generate(base({ route: [{ provider: 'b', model: 'custom' }] }));
    expect(r2.model).toBe('custom');
    expect(a2.generate).not.toHaveBeenCalled();
  });

  it('retries retryable errors then succeeds, logging a usage row per attempt', async () => {
    let n = 0;
    const a = fakeProvider('a', async (_r, m) => {
      if (++n < 3) throw new LlmError('server', 'boom');
      return resp('a', m);
    });
    const { svc, usage } = setup([a], [A]);
    const r = await svc.generate(base({ userId: 'u1' }));
    expect(r.provider).toBe('a');
    expect(a.generate).toHaveBeenCalledTimes(3);
    expect(svc.sleep).toHaveBeenCalledTimes(2);
    await new Promise((r) => setImmediate(r));
    expect(usage.map((u) => u.success)).toEqual([false, false, true]);
    expect(usage[2]).toMatchObject({ userId: 'u1', task: 'qa_agent', provider: 'a', model: 'ma', inputTokens: 1, outputTokens: 2 });
    expect(usage[0].error).toContain('server');
  });

  it('fails over to next entry after exhausting retries', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('server', 'down'); });
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc } = setup([a, b]);
    const r = await svc.generate(base());
    expect(r.provider).toBe('b');
    expect(a.generate).toHaveBeenCalledTimes(3);
  });

  it('does not retry non-retryable errors but fails over (refusal)', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('refusal', 'no'); });
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc } = setup([a, b]);
    expect((await svc.generate(base())).provider).toBe('b');
    expect(a.generate).toHaveBeenCalledTimes(1);
  });

  it('rate limit with long retry-after sets cooldown and fails over immediately; cooldown entry is skipped next time', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('rate_limit', 'rl', 45_000); });
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc, store } = setup([a, b]);
    expect((await svc.generate(base())).provider).toBe('b');
    expect(a.generate).toHaveBeenCalledTimes(1);
    expect(svc.sleep).not.toHaveBeenCalled();
    expect(store.set).toHaveBeenCalledWith('llm-cooldown:a:ma', expect.any(String), 45);
    expect(await svc.isInCooldown('a', 'ma')).toBe(true);

    await svc.generate(base());
    expect(a.generate).toHaveBeenCalledTimes(1); // skipped
  });

  it('a limit on one user’s own key does not stop others, and is reported with the time it ends', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m));
    a.generate.mockRejectedValueOnce(new LlmError('rate_limit', 'day', 3600_000));
    const { config, store, kv } = setup([a], [A]);
    let user: string | undefined;
    const creds = { runWithUser: async (u: string | undefined, fn: () => Promise<unknown>) => { user = u; return fn(); }, ownKeyUser: () => user };
    const svc = new LlmService([a], config as any, store as any, { llmUsage: { create: vi.fn(async () => ({})) } } as any, creds as any);
    await expect(svc.generate(base({ userId: 'u1' }))).rejects.toMatchObject({ kind: 'rate_limit' });
    expect([...kv.keys()]).toEqual(['llm-cooldown:a:ma:u1']);
    expect((await svc.generate(base({ userId: 'u2' }))).provider).toBe('a');
    const { configured, availableAt } = await svc.availability('u1', 'job_match');
    expect(configured).toBe(true);
    expect(availableAt!.getTime()).toBeGreaterThan(Date.now() + 3500_000);
    expect(await svc.availability('u2', 'job_match')).toEqual({ configured: true, availableAt: null });
  });

  it('all entries cooling down -> rate_limit with the soonest remaining cooldown', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m));
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc, kv } = setup([a, b]);
    kv.set('llm-cooldown:a:ma', String(Date.now() + 40_000));
    kv.set('llm-cooldown:b:mb', String(Date.now() + 10_000));
    const err = await svc.generate(base()).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe('rate_limit');
    expect(err.retryAfterMs).toBeGreaterThan(5_000);
    expect(err.retryAfterMs).toBeLessThanOrEqual(10_000);
    expect(a.generate).not.toHaveBeenCalled();
  });

  it('no configured entries -> auth error', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m), false);
    const { svc } = setup([a], [A]);
    const err = await svc.generate(base()).catch((e) => e);
    expect(err.kind).toBe('auth');
  });

  it('short rate limit retries inline and defaults cooldown to 60s', async () => {
    let n = 0;
    const a = fakeProvider('a', async (_r, m) => {
      if (n++ === 0) throw new LlmError('rate_limit', 'rl', 2000);
      return resp('a', m);
    });
    const { svc } = setup([a], [A]);
    await svc.generate(base());
    expect(a.generate).toHaveBeenCalledTimes(2);
    expect(svc.sleep).toHaveBeenCalledTimes(1);

    const a2 = fakeProvider('a', async () => { throw new LlmError('rate_limit', 'rl'); });
    const { svc: s2, store } = setup([a2], [A]);
    await expect(s2.generate(base())).rejects.toBeInstanceOf(LlmError);
    expect(store.set).toHaveBeenCalledWith('llm-cooldown:a:ma', expect.any(String), 60);
  });

  it('throws a summarizing LlmError when all entries fail', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('auth', 'bad key'); });
    const b = fakeProvider('b', async () => { throw new LlmError('bad_request', 'nope'); });
    const { svc } = setup([a, b]);
    const err = await svc.generate(base()).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.message).toContain('a:ma');
    expect(err.message).toContain('b:mb');
  });

  it('pin: uses only the pinned entry with retries and no failover', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('server', 'down'); });
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    const { svc } = setup([a, b]);
    await expect(svc.generate(base(), { pin: A })).rejects.toMatchObject({ kind: 'server' });
    expect(a.generate).toHaveBeenCalledTimes(3);
    expect(b.generate).not.toHaveBeenCalled();

    const ok = await svc.generate(base(), { pin: B });
    expect(ok.provider).toBe('b');
  });

  it('pin: fails fast when pinned entry is in cooldown', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m));
    const { svc, kv } = setup([a]);
    kv.set('llm-cooldown:a:ma', String(Date.now() + 30_000));
    await expect(svc.generate(base(), { pin: A })).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(a.generate).not.toHaveBeenCalled();
  });

  it('times out via AbortController', async () => {
    const a = fakeProvider('a', (_r, _m, signal) => new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new Error('aborted')));
    }));
    const { svc } = setup([a], [A], 20);
    const err = await svc.generate(base()).catch((e) => e);
    expect(err.kind).toBe('timeout');
    expect(a.generate).toHaveBeenCalledTimes(3);
  });
});

describe('LlmService timeouts', () => {
  it('moves to the next model at once instead of trying the slow one again', async () => {
    const a = fakeProvider('a', (_r, _m, signal) => new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new Error('aborted')));
    }));
    const b = fakeProvider('b', async (_r, m) => resp('b', m));
    expect((await setup([a, b], [A, B], 20).svc.generate(base())).provider).toBe('b');
    expect(a.generate).toHaveBeenCalledTimes(1);
  });
});

describe('LlmService.generateJSON', () => {
  const schema = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] };
  let usage: any[];

  beforeEach(() => { usage = []; });

  it('parses fenced JSON and passes jsonSchema', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m, '```json\n{"n": 3}\n```'));
    const { svc } = setup([a], [A]);
    const out = await svc.generateJSON<{ n: number }>('supervisor', 's', 'u', schema);
    expect(out).toEqual({ n: 3 });
    expect(a.generate.mock.calls[0][0].jsonSchema).toBe(schema);
  });

  it('does one repair attempt on the same entry with the validation errors', async () => {
    const outputs = ['{"n":"x"}', '{"n": 7}'];
    const a = fakeProvider('a', async (_r, m) => resp('a', m, outputs.shift()!));
    const b = fakeProvider('b', async (_r, m) => resp('b', m, '{"n":1}'));
    const { svc, usage: u } = setup([a, b]);
    const out = await svc.generateJSON<{ n: number }>('supervisor', 's', 'u', schema);
    expect(out).toEqual({ n: 7 });
    expect(b.generate).not.toHaveBeenCalled();
    const repairReq = a.generate.mock.calls[1][0] as LlmRequest;
    expect(repairReq.messages).toHaveLength(3);
    expect(repairReq.messages[2].role).toBe('user');
    expect((repairReq.messages[2].parts[0] as any).text).toContain('invalid');
    await new Promise((r) => setImmediate(r));
    expect(u).toHaveLength(2);
  });

  it('fails over to the next entry when repair also fails', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m, 'not json'));
    const b = fakeProvider('b', async (_r, m) => resp('b', m, '{"n":2}'));
    const { svc } = setup([a, b]);
    expect(await svc.generateJSON('supervisor', 's', 'u', schema)).toEqual({ n: 2 });
    expect(a.generate).toHaveBeenCalledTimes(2);
  });

  it('throws invalid_output when every entry fails validation', async () => {
    const a = fakeProvider('a', async (_r, m) => resp('a', m, '{}'));
    const { svc } = setup([a], [A]);
    await expect(svc.generateJSON('supervisor', 's', 'u', schema)).rejects.toMatchObject({ kind: 'invalid_output' });
  });
});

describe('parseJsonLoose', () => {
  it('handles fences and surrounding prose', () => {
    expect(parseJsonLoose('```\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('Here: {"a":[1,2]} done')).toEqual({ a: [1, 2] });
  });
});

describe('LlmService.embed', () => {
  const E1: RouteEntry = { provider: 'e1', model: 'm1' };
  const E2: RouteEntry = { provider: 'e2', model: 'm2' };
  const embedder = (id: string, fn?: (texts: string[]) => Promise<any>, configured = true) => ({
    id, isConfigured: () => configured, listModels: async () => [], generate: vi.fn(),
    embed: vi.fn(async (texts: string[], model: string) =>
      fn ? fn(texts) : { vectors: texts.map((t) => [t.length]), model, usage: { inputTokens: texts.length } }),
  }) as unknown as LlmProvider & { embed: ReturnType<typeof vi.fn> };

  function setupE(providers: LlmProvider[], route: RouteEntry[] = [E1, E2]) {
    const ctx = setup(providers);
    const config = Object.assign(ctx.config, { getEmbedRoute: vi.fn(async () => route) });
    return { ...ctx, config };
  }

  it('uses the embedding route, skipping providers without embed() or unconfigured', async () => {
    const noEmbed = fakeProvider('e1', async (_r, m) => resp('e1', m));
    const unconf = embedder('e2', undefined, false);
    const ok = embedder('e3');
    const { svc } = setupE([noEmbed, unconf, ok], [E1, E2, { provider: 'e3', model: 'm3' }]);
    const r = await svc.embed(['a', 'bb']);
    expect(r).toEqual({ vectors: [[1], [2]], provider: 'e3', model: 'm3' });
    expect(unconf.embed).not.toHaveBeenCalled();
  });

  it('req route override beats config; no embedder -> auth error', async () => {
    const p = embedder('e2');
    const { svc, config } = setupE([p]);
    expect((await svc.embed(['a'], { route: [E2] })).model).toBe('m2');
    expect(config.getEmbedRoute).not.toHaveBeenCalled();
    await expect(setupE([fakeProvider('e1', async () => resp('e1', 'm'))]).svc.embed(['a'])).rejects.toMatchObject({ kind: 'auth' });
  });

  it('batches 100 texts per call on one entry and preserves order', async () => {
    const p = embedder('e1');
    const { svc, usage } = setupE([p]);
    const texts = Array.from({ length: 250 }, (_, i) => 'x'.repeat(i + 1));
    const r = await svc.embed(texts);
    expect(p.embed.mock.calls.map((c) => c[0].length)).toEqual([100, 100, 50]);
    expect(r.vectors).toHaveLength(250);
    expect(r.vectors[249]).toEqual([250]);
    await new Promise((res) => setTimeout(res, 0));
    expect(usage).toHaveLength(3);
    expect(usage[0]).toMatchObject({ task: 'embedding', provider: 'e1', model: 'm1', inputTokens: 100, outputTokens: 0, success: true });
  });

  it('fails over to the next provider and logs failures', async () => {
    const bad = embedder('e1', async () => { throw new LlmError('auth', 'nope'); });
    const good = embedder('e2');
    const { svc, usage } = setupE([bad, good]);
    const r = await svc.embed(['a']);
    expect(r.provider).toBe('e2');
    await new Promise((res) => setTimeout(res, 0));
    expect(usage.map((u) => [u.provider, u.success])).toEqual([['e1', false], ['e2', true]]);
    expect(usage[0].error).toContain('auth');
  });

  it('retries retryable errors and sets a cooldown on rate limits', async () => {
    let n = 0;
    const p = embedder('e1', async (t) => {
      if (n++ === 0) throw new LlmError('rate_limit', 'rl', 1000);
      return { vectors: t.map(() => [0]), model: 'm1' };
    });
    const { svc, store } = setupE([p]);
    await svc.embed(['a']);
    expect(p.embed).toHaveBeenCalledTimes(2);
    expect(store.set).toHaveBeenCalled();
  });

  it('restarts the whole call on the next entry when a later batch fails (vectors stay single-model)', async () => {
    let n = 0;
    const flaky = embedder('e1', async (t) => {
      if (++n === 2) throw new LlmError('bad_request', 'x');
      return { vectors: t.map(() => [1]), model: 'm1' };
    });
    const good = embedder('e2');
    const { svc } = setupE([flaky, good]);
    const r = await svc.embed(Array.from({ length: 150 }, () => 'a'));
    expect(r.provider).toBe('e2');
    expect(r.vectors).toHaveLength(150);
    expect(good.embed.mock.calls.map((c) => c[0].length)).toEqual([100, 50]);
  });

  it('empty input returns without calling providers', async () => {
    const p = embedder('e1');
    expect((await setupE([p]).svc.embed([])).vectors).toEqual([]);
    expect(p.embed).not.toHaveBeenCalled();
  });
});

describe('LlmService BYOK wiring', () => {
  it('runs generate and embed under the caller userId so providers resolve the user key', async () => {
    const seen: (string | undefined)[] = [];
    const creds = { runWithUser: vi.fn(async (uid: string | undefined, fn: () => Promise<unknown>) => { seen.push(uid); return fn(); }) };
    const a = {
      id: 'a', isConfigured: () => true, listModels: async () => [],
      generate: vi.fn(async (_r: LlmRequest, m: string) => resp('a', m)),
      embed: vi.fn(async (t: string[]) => ({ vectors: t.map(() => [1]), model: 'me' })),
    } as unknown as LlmProvider;
    const base = setup([a], [A]);
    const svc = new LlmService([a], base.config as any, base.store as any, { llmUsage: { create: vi.fn(async () => ({})) } } as any, creds as any);
    svc.sleep = vi.fn(async () => {});
    await svc.generate({ task: 'qa_agent', system: 's', messages: [], userId: 'u1' });
    await svc.embed(['x'], { userId: 'u2', route: [A] });
    await svc.embed(['x'], { route: [A] });
    expect(seen).toEqual(['u1', 'u2', undefined]);
  });
});

describe('work that is too large for a model', () => {
  it('waits for the resting one before it, not for the one it does not fit', async () => {
    const a = fakeProvider('a', async () => { throw new LlmError('rate_limit', 'used up', 3_600_000); });
    const b = Object.assign(fakeProvider('b', async (_r, m) => resp('b', m)), { fits: () => false });
    const { svc } = setup([a, b]);
    await expect(svc.generate(base())).rejects.toMatchObject({ kind: 'rate_limit' });
    await expect(svc.generate(base())).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(b.generate).not.toHaveBeenCalled();
    expect(a.generate).toHaveBeenCalledTimes(1);
  });
  it('tells which model gave an answer', async () => {
    const { svc } = setup([fakeProvider('a', async () => { throw new LlmError('bad_request', 'no'); }), fakeProvider('b', async (_r, m) => resp('b', m, '{}'))]);
    const by: RouteEntry[] = [];
    await svc.generateJSON('job_match', 's', 'u', { type: 'object' }, { onAnswer: (e) => by.push(e) });
    expect(by).toEqual([B]);
  });
});
