import { describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicProvider } from './anthropic.provider';
import { LlmError, LlmMessage } from '../llm.types';

const cfg = (over: any = {}) => ({
  get: async () => ({ default: [], tasks: {}, timeoutMs: 1000, anthropic: { serverFallback: false, ...over } }),
});

function make(create: any, over: any = {}, betaCreate?: any) {
  const p = new AnthropicProvider({ resolve: () => 'key' } as any, cfg(over) as any);
  const fake = { messages: { create }, beta: { messages: { create: betaCreate ?? vi.fn() } } };
  p.clientFactory = () => fake as any;
  return { p, fake };
}

const msg = (over: any = {}) => ({
  content: [{ type: 'text', text: 'hi' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 4 },
  ...over,
});

const user = (text: string): LlmMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const signal = new AbortController().signal;

describe('AnthropicProvider', () => {
  it('builds request with tools, effort, no sampling params, auto tool_choice', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p } = make(create);
    await p.generate(
      {
        task: 'page_classify', system: 'sys', messages: [user('x')],
        tools: [{ name: 't', description: 'd', parameters: { type: 'object', properties: { a: { type: 'string' } } } }],
      },
      'claude-opus-5-5', signal,
    );
    const [params, opts] = create.mock.calls[0];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.max_tokens).toBe(16000);
    expect(params.tools[0]).toMatchObject({ name: 't', description: 'd', input_schema: { type: 'object' } });
    expect(params.tool_choice).toEqual({ type: 'auto' });
    expect(params.output_config.effort).toBe('low');
    for (const k of ['temperature', 'top_p', 'top_k', 'thinking']) expect(params).not.toHaveProperty(k);
    expect(opts.signal).toBe(signal);
  });

  it('uses per-task effort defaults and config overrides', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p } = make(create, { effort: { job_match: 'max' } });
    const run = (task: any) => p.generate({ task, system: '', messages: [user('x')] }, 'm', signal);
    await run('resume_tailor');
    await run('qa_agent');
    await run('job_match');
    expect(create.mock.calls.map((c) => c[0].output_config.effort)).toEqual(['high', 'medium', 'max']);
  });

  it('sends json_schema output format with additionalProperties:false', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p } = make(create);
    await p.generate(
      {
        task: 'jd_analysis', system: 's', messages: [user('x')],
        jsonSchema: { type: 'object', properties: { a: { type: 'array', items: { type: 'object', properties: { b: { type: 'string', maxLength: 3 } } } } } },
      },
      'm', signal,
    );
    const fmt = create.mock.calls[0][0].output_config.format;
    expect(fmt.type).toBe('json_schema');
    expect(fmt.schema.additionalProperties).toBe(false);
    expect(fmt.schema.properties.a.items.additionalProperties).toBe(false);
    expect(fmt.schema.properties.a.items.properties.b).toEqual({ type: 'string' });
  });

  it('groups tool_results in one user message and replays providerState verbatim', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p } = make(create);
    const raw = [
      { type: 'thinking', thinking: 'hmm', signature: 'sig' },
      { type: 'tool_use', id: 'tu1', name: 'a', input: {} },
      { type: 'tool_use', id: 'tu2', name: 'b', input: {} },
    ];
    const messages: LlmMessage[] = [
      user('go'),
      { role: 'assistant', parts: [], providerState: { provider: 'anthropic', data: raw } },
      {
        role: 'user',
        parts: [
          { type: 'tool_result', callId: 'tu1', name: 'a', result: { ok: 1 } },
          { type: 'tool_result', callId: 'tu2', name: 'b', result: { error: 'x' }, isError: true },
        ],
      },
    ];
    await p.generate({ task: 'qa_agent', system: '', messages }, 'm', signal);
    const sent = create.mock.calls[0][0].messages;
    expect(sent).toHaveLength(3);
    expect(sent[1].content).toBe(raw);
    expect(sent[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 'tu1', content: '{"ok":1}' },
      { type: 'tool_result', tool_use_id: 'tu2', content: '{"error":"x"}', is_error: true },
    ]);
  });

  it('builds text/tool_use blocks when providerState is from another provider', () => {
    const { p } = make(vi.fn());
    const out = p.toAnthropicMessages([
      {
        role: 'assistant',
        parts: [{ type: 'text', text: 'ok' }, { type: 'tool_call', id: 'c1', name: 'n', args: { x: 1 } }],
        providerState: { provider: 'gemini', data: [{ text: 'zzz' }] },
      },
    ]);
    expect(out[0].content).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'tool_use', id: 'c1', name: 'n', input: { x: 1 } },
    ]);
  });

  it('maps response: tool_use, usage, providerState', async () => {
    const content = [
      { type: 'thinking', thinking: 't', signature: 's' },
      { type: 'text', text: 'calling' },
      { type: 'tool_use', id: 'x1', name: 'fn', input: { q: 1 } },
    ];
    const { p } = make(vi.fn().mockResolvedValue(msg({ content, stop_reason: 'tool_use' })));
    const r = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'claude-opus-5-5', signal);
    expect(r.stopReason).toBe('tool_use');
    expect(r.text).toBe('calling');
    expect(r.toolCalls).toEqual([{ id: 'x1', name: 'fn', args: { q: 1 } }]);
    expect(r.usage).toEqual({ inputTokens: 3, outputTokens: 4 });
    expect(r.assistantMessage.providerState).toEqual({ provider: 'anthropic', data: content });
  });

  it.each([
    ['end_turn', 'end'], ['stop_sequence', 'end'], ['max_tokens', 'max_tokens'],
  ])('maps stop_reason %s', async (sr, expected) => {
    const { p } = make(vi.fn().mockResolvedValue(msg({ stop_reason: sr })));
    const r = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal);
    expect(r.stopReason).toBe(expected);
  });

  it('throws non-retryable refusal LlmError', async () => {
    const { p } = make(vi.fn().mockResolvedValue(msg({ stop_reason: 'refusal' })));
    const err = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe('refusal');
    expect(err.retryable).toBe(false);
  });

  it('uses beta endpoint with fallbacks when serverFallback is on', async () => {
    const beta = vi.fn().mockResolvedValue(msg());
    const create = vi.fn();
    const { p } = make(create, { serverFallback: true }, beta);
    await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal);
    expect(create).not.toHaveBeenCalled();
    expect(beta.mock.calls[0][0]).toMatchObject({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  });

  describe('error mapping', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    const cases: Array<[string, any, string, number?]> = [
      ['429', new Anthropic.RateLimitError(429, {}, 'rl', h({ 'retry-after': '7' })), 'rate_limit', 7000],
      ['401', new Anthropic.AuthenticationError(401, {}, 'a', h({})), 'auth'],
      ['403', new Anthropic.PermissionDeniedError(403, {}, 'a', h({})), 'auth'],
      ['400', new Anthropic.BadRequestError(400, {}, 'b', h({})), 'bad_request'],
      ['500', new Anthropic.InternalServerError(500, {}, 's', h({})), 'server'],
      ['timeout', new Anthropic.APIConnectionTimeoutError(), 'timeout'],
      ['conn', new Anthropic.APIConnectionError({ message: 'c' }), 'network'],
    ];
    it.each(cases)('%s', async (_n, sdkErr, kind, retryAfter) => {
      const { p } = make(vi.fn().mockRejectedValue(sdkErr));
      const err = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect(err.kind).toBe(kind);
      expect(err.retryAfterMs).toBe(retryAfter);
    });
  });

  it('listModels falls back to static list on failure', async () => {
    const { p, fake } = make(vi.fn());
    (fake as any).models = { list: () => { throw new Error('boom'); } };
    const models = await p.listModels();
    expect(models.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  });
});
