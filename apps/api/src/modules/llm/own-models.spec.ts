import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderCredentialResolver } from './credential-resolver';
import { LlmService } from './llm.service';
import { LlmError, LlmProvider, RouteEntry } from './llm.types';
import { ownRoute, readOwnModels } from './own-models';
import { ClaudeCodeProvider, claudeError } from './providers/claude-code.provider';
import { GroqProvider, OpenRouterProvider } from './providers/free.providers';
import { OllamaProvider } from './providers/ollama.provider';

const STANDARD: RouteEntry[] = [{ provider: 'gemini', model: 'g1' }, { provider: 'gemini', model: 'g2' }];
const names = (r: RouteEntry[]) => r.map((e) => `${e.provider}:${e.model}`);

describe('the owner’s order of models', () => {
  it('is only Gemini until something is switched on', () => {
    for (const task of ['job_match', 'field_decision', 'draft', 'resume_tailor', 'page_classify'] as const) {
      expect(ownRoute(readOwnModels(undefined), task, STANDARD)).toEqual(STANDARD);
    }
  });
  it('adds what is switched on after Gemini, and keeps the small model off forms until the owner adds it', () => {
    const on = { ollama: true, claude_code: true };
    expect(names(ownRoute(readOwnModels({ on }), 'job_match', STANDARD))).toEqual(['gemini:g1', 'gemini:g2', 'ollama:qwen3.5:4b-mlx', 'claude_code:haiku']);
    expect(names(ownRoute(readOwnModels({ on }), 'field_decision', STANDARD))).toEqual(['gemini:g1', 'gemini:g2', 'claude_code:haiku']);
    const added = { on, chains: { answers: [{ provider: 'ollama', model: 'x' }, { provider: 'gemini', model: 'auto' }] } };
    expect(names(ownRoute(readOwnModels(added), 'field_decision', STANDARD))).toEqual(['ollama:x', 'gemini:g1', 'gemini:g2']);
  });
  it('never uses a connection that is off, even when it is in an order', () => {
    const own = readOwnModels({ on: { gemini: false, ollama: true }, chains: { scoring: [{ provider: 'groq', model: 'm' }, { provider: 'gemini', model: 'g1' }] } });
    expect(names(ownRoute(own, 'job_match', STANDARD))).toEqual(['ollama:qwen3.5:4b-mlx']);
    expect(names(ownRoute(own, 'field_decision', STANDARD))).toEqual(['ollama:qwen3.5:4b-mlx']); // all there is
  });
  it('leaves search embeddings alone, and survives nonsense in the database', () => {
    expect(ownRoute(readOwnModels({ on: { ollama: true } }), 'embedding', STANDARD)).toEqual(STANDARD);
    expect(readOwnModels({ on: { groq: 'yes' }, chains: { scoring: [{ provider: 'evil', model: 'm' }, { provider: 'groq', model: '--flag' }] }, claudeDailyCap: -4 }))
      .toEqual({ on: { gemini: true, ollama: false, claude_code: false, groq: false, openrouter: false }, chains: {}, claudeDailyCap: 20 });
  });
});

function world(o: { config?: unknown; admin?: string; local?: string; used?: number } = {}) {
  const prisma = {
    user: { findFirst: vi.fn(async () => (o.admin === undefined ? { id: 'me' } : { id: o.admin })) },
    userProviderKey: { findMany: async () => [{ provider: 'groq', encryptedKey: 'k' }] },
    aiModelSettings: { findUnique: async () => ({ config: o.config }) },
    llmUsage: { create: vi.fn(async () => ({})), count: vi.fn(async ({ where }: any) => (where.error ? 0 : o.used ?? 0)) },
  };
  const creds = new ProviderCredentialResolver({ get: (k: string) => (k === 'QWIKAPPLY_LOCAL_AI' ? o.local ?? 'true' : undefined) } as any, prisma as any, { decrypt: (s: string) => s } as any);
  const kv = new Map<string, string>();
  const store = { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: string) => void kv.set(k, v) };
  const provider = (id: string, fn: () => string, extra = {}) => ({
    id, isConfigured: () => id === 'gemini' || creds.mayUse(id as any), listModels: async () => [],
    generate: vi.fn(async (_r: any, model: string) => ({ text: fn(), toolCalls: [], stopReason: 'end', usage: { inputTokens: 0, outputTokens: 0 }, provider: id, model, assistantMessage: { role: 'assistant', parts: [] } })), ...extra,
  }) as unknown as LlmProvider & { generate: ReturnType<typeof vi.fn> };
  const make = (providers: LlmProvider[]) => {
    const svc = new LlmService(providers, { getRoute: async () => STANDARD, get: async () => ({ timeoutMs: 1000 }) } as any, store as any, prisma as any, creds);
    svc.sleep = async () => {};
    return svc;
  };
  return { creds, kv, provider, make, prisma };
}
const usedUp = (ms = 3600_000) => () => { throw new LlmError('rate_limit', 'day', ms); };

describe('falling back and coming back', () => {
  it('goes down the order when Gemini is used up, and returns to Gemini when its limit is reset', async () => {
    const w = world({ config: { on: { ollama: true } } });
    let left = false;
    const gemini = w.provider('gemini', () => (left ? 'back' : usedUp()()));
    const svc = w.make([gemini, w.provider('ollama', () => 'local')]);
    expect(await svc.generateText('job_match', 's', 'u', { userId: 'me' })).toBe('local');
    expect(await svc.next('me', 'job_match')).toEqual({ provider: 'ollama', model: 'qwen3.5:4b-mlx' });
    left = true;
    w.kv.clear();
    expect(await svc.generateText('job_match', 's', 'u', { userId: 'me' })).toBe('back');
  });
  it('waits for Gemini when the fallback fails, instead of giving up', async () => {
    const w = world({ config: { on: { ollama: true } } });
    const svc = w.make([w.provider('gemini', usedUp()), w.provider('ollama', () => { throw new LlmError('network', 'not running'); })]);
    await expect(svc.generateText('job_match', 's', 'u', { userId: 'me' })).rejects.toBeTruthy();
    const err = await svc.generateText('job_match', 's', 'u', { userId: 'me' }).catch((e) => e);
    expect(err.kind).toBe('rate_limit');
    expect(err.retryAfterMs).toBeGreaterThan(3500_000);
  });
  it('gives other people, and this computer’s owner on a server, only the standard models', async () => {
    const config = { on: { ollama: true, claude_code: true, groq: true } };
    for (const [w, user] of [[world({ config }), 'someone'], [world({ config, local: '' }), 'me'], [world({ config, admin: 'other' }), 'me'], [world({ config }), undefined]] as const) {
      const others = ['ollama', 'claude_code', 'groq'].map((id) => w.provider(id, () => 'no'));
      const svc = w.make([w.provider('gemini', usedUp()), ...others]);
      await expect(svc.generateText('job_match', 's', 'u', { userId: user })).rejects.toMatchObject({ kind: 'rate_limit' });
      // Not even when asked for by name, as an order saved for everyone could.
      await expect(svc.generateText('job_match', 's', 'u', { userId: user, route: [{ provider: 'claude_code', model: 'haiku' }] })).rejects.toBeTruthy();
      for (const p of others) expect(p.generate).not.toHaveBeenCalled();
    }
  });
  it('stops at the daily cap on the Claude plan, also when several ask at once, and says when it is ready again', async () => {
    const w = world({ config: { on: { gemini: false, claude_code: true }, claudeDailyCap: 5 }, used: 3 });
    const claude = w.provider('claude_code', () => 'hi');
    const svc = w.make([claude]);
    const all = await Promise.allSettled(Array.from({ length: 6 }, () => svc.generateText('draft', 's', 'u', { userId: 'me' })));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(claude.generate).toHaveBeenCalledTimes(2);
    expect(await svc.planUsedToday('me')).toBe(5);
    const err = await svc.generateText('draft', 's', 'u', { userId: 'me' }).catch((e) => e);
    expect(err.kind).toBe('rate_limit');
    expect(err.retryAfterMs).toBeLessThanOrEqual(24 * 3600_000);
    expect((await svc.availability('me', 'draft')).availableAt).toBeTruthy();
    expect([...w.kv.keys()]).toEqual([]); // a raised cap counts at once
  });
  it('does not count questions the plan refused', async () => {
    const w = world({ config: { on: { claude_code: true } }, used: 0 });
    const svc = w.make([w.provider('gemini', usedUp()), w.provider('claude_code', usedUp())]);
    await svc.generateText('draft', 's', 'u', { userId: 'me' }).catch(() => undefined);
    expect(await svc.planUsedToday('me')).toBe(0);
  });
  it('gives work with tools to a model that can use them', async () => {
    const w = world({ config: { on: { gemini: false, claude_code: true, groq: true } } });
    const claude = w.provider('claude_code', () => 'no', { noTools: true });
    const svc = w.make([claude, w.provider('groq', () => 'yes')]);
    const r = await svc.generate({ task: 'qa_agent', system: '', messages: [], userId: 'me', tools: [{ name: 't', description: '', parameters: {} }] });
    expect(r.provider).toBe('groq');
    expect(claude.generate).not.toHaveBeenCalled();
  });
});

const on = { mayUse: () => true, resolve: () => 'key' } as any;
const ask = (extra = {}) => ({ task: 'draft' as const, system: 'sys', messages: [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'my resume' }] }], ...extra });
const signal = () => new AbortController().signal;

describe('the model on this computer', () => {
  const server = (body: unknown, status = 200) => vi.fn(async (..._args: any[]) => new Response(JSON.stringify(body), { status }));
  it('asks only this computer, holds the answer to the schema, and reads what comes back', async () => {
    const p = new OllamaProvider(on);
    const fetch = server({ message: { content: '{"a":1}' }, done_reason: 'stop', prompt_eval_count: 5, eval_count: 2 });
    p.fetch = fetch as any;
    const r = await p.generate(ask({ jsonSchema: { type: 'object' } }), 'qwen', signal());
    expect(r).toMatchObject({ text: '{"a":1}', provider: 'ollama', model: 'qwen', usage: { inputTokens: 5, outputTokens: 2 } });
    expect(String(fetch.mock.calls[0][0])).toMatch(/^http:\/\/127\.0\.0\.1:11434\//);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ stream: false, think: false, format: { type: 'object' }, options: { num_ctx: 8192 } });
  });
  it('makes room for a long question, and refuses one that would be cut without a word', async () => {
    const p = new OllamaProvider(on);
    const fetch = server({ message: { content: 'x' } });
    p.fetch = fetch as any;
    await p.generate(ask({ system: 'x'.repeat(25_000) }), 'qwen', signal());
    expect(JSON.parse(fetch.mock.calls[0][1].body).options.num_ctx).toBe(16384);
    await expect(p.generate(ask({ system: 'x'.repeat(60_000) }), 'qwen', signal())).rejects.toMatchObject({ kind: 'bad_request' });
  });
  it('leaves out models that Ollama runs on its own servers', async () => {
    const p = new OllamaProvider(on);
    p.fetch = server({ models: [{ name: 'qwen3.5:4b-mlx' }, { name: 'gpt-oss:120b-cloud' }, { name: 'nomic-embed-text' }] }) as any;
    expect((await p.listModels()).map((m) => m.id)).toEqual(['qwen3.5:4b-mlx']);
    await expect(p.generate(ask(), 'gpt-oss:120b-cloud', signal())).rejects.toMatchObject({ kind: 'bad_request' });
  });
  it('says so when Ollama is closed or the model is missing', async () => {
    const p = new OllamaProvider(on);
    p.fetch = vi.fn(async () => { throw new TypeError('fetch failed'); }) as any;
    await expect(p.generate(ask(), 'qwen', signal())).rejects.toMatchObject({ kind: 'network' });
    p.fetch = server({ error: 'not found' }, 404) as any;
    await expect(p.generate(ask(), 'qwen', signal())).rejects.toThrow(/not downloaded/);
  });
});

describe('the Claude plan', () => {
  const claude = (out: unknown) => {
    const p = new ClaudeCodeProvider(on);
    p.find = () => '/bin/claude';
    const run = vi.fn(async (..._args: any[]) => ({ out: typeof out === 'string' ? out : JSON.stringify(out), code: 0 }));
    p.run = run as any;
    return { p, run };
  };
  it('keeps the question off the command line, and gives Claude no tools', async () => {
    const { p, run } = claude({ type: 'result', is_error: false, result: 'hi', usage: { input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 1 } });
    const r = await p.generate(ask({ jsonSchema: { type: 'object' } }), 'haiku', signal());
    expect(r).toMatchObject({ text: 'hi', provider: 'claude_code', usage: { inputTokens: 7, outputTokens: 1 } });
    const [, args, input] = run.mock.calls[0];
    expect(args.join(' ')).not.toContain('my resume');
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(input).toContain('my resume');
    expect(input).toContain('JSON schema');
  });
  it('asks one question at a time', async () => {
    const { p } = claude('');
    let busy = 0;
    let most = 0;
    p.run = async () => { most = Math.max(most, ++busy); await new Promise((r) => setTimeout(r, 5)); busy--; return { out: '{"result":"ok"}', code: 0 }; };
    await Promise.all([1, 2, 3].map(() => p.generate(ask(), 'haiku', signal())));
    expect(most).toBe(1);
  });
  it('understands when the plan is used up, and until when', () => {
    const now = new Date(2026, 11, 26, 17, 0);
    const err = claudeError('You\'ve hit your 5-hour limit · resets 8:10pm (Asia/Calcutta)', now);
    expect(err.kind).toBe('rate_limit');
    expect(err.retryAfterMs).toBe((3 * 60 + 11) * 60_000);
    expect(claudeError('You\'ve hit your 5-hour limit · resets 1am', now).retryAfterMs).toBe((8 * 60 + 1) * 60_000);
    expect(claudeError('Weekly limit reached · resets Dec 30 at 5pm', now)).toMatchObject({ kind: 'rate_limit', retryAfterMs: 3600_000 });
    expect(claudeError('Not logged in · Please run /login').kind).toBe('auth');
  });
  it('reports a missing program and a broken answer', async () => {
    const { p } = claude('garbage');
    await expect(p.generate(ask(), 'haiku', signal())).rejects.toMatchObject({ kind: 'server' });
    p.find = () => null;
    await expect(p.generate(ask(), 'haiku', signal())).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('free services', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] };
  const listen = () => {
    const fetch = vi.fn(async (..._args: any[]) => new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    return () => ({ url: String(fetch.mock.calls[0][0]), body: JSON.parse(fetch.mock.calls[0][1].body), calls: fetch.mock.calls.length });
  };
  it('Groq gets small requests at its own address', async () => {
    const sent = listen();
    const r = await new GroqProvider(on).generate(ask(), 'openai/gpt-oss-120b', signal());
    expect(r.provider).toBe('groq');
    expect(sent().url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(sent().body).toMatchObject({ max_completion_tokens: 3000, reasoning_effort: 'low' });
  });
  it('Groq says how much it takes: the next try asks for less, and what can never fit goes elsewhere', async () => {
    const tooLarge = { error: { message: 'Request too large for model `m` on tokens per minute (TPM): Limit 8000, Requested 9100, please reduce' } };
    const fetch = vi.fn(async (..._a: any[]) => fetch.mock.calls.length === 1
      ? new Response(JSON.stringify(tooLarge), { status: 413, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const p = new GroqProvider(on);
    const sized = (chars: number, extra = {}) => ({ ...ask(), messages: [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'x'.repeat(chars) }] }], ...extra });
    expect(p.fits(sized(90_000), 'm')).toBe(true); // not known yet
    await p.generate(sized(21_000), 'm', signal());
    expect(fetch).toHaveBeenCalledTimes(2);
    const room = JSON.parse(fetch.mock.calls[1][1].body).max_completion_tokens;
    expect(room).toBeGreaterThanOrEqual(1500);
    expect(room).toBeLessThan(2400);
    expect(p.fits(sized(21_000), 'm')).toBe(true);
    expect(p.fits(sized(21_000, { tools: [{ name: 't', description: '', parameters: {} }] }), 'm')).toBe(false);
    expect(p.fits(sized(30_000), 'm')).toBe(false);
  });
  it('OpenRouter never keeps the resume, and never costs money', async () => {
    const sent = listen();
    const p = new OpenRouterProvider(on);
    await p.generate(ask(), 'openrouter/free', signal());
    expect(sent().url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(sent().body.provider).toEqual({ data_collection: 'deny' });
    await expect(p.generate(ask(), 'anthropic/claude-opus', signal())).rejects.toMatchObject({ kind: 'bad_request' });
    expect(sent().calls).toBe(1);
  });
});
