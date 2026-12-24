import { describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { BedrockProvider } from './bedrock.provider';
import { LlmError, LlmMessage } from '../llm.types';

const cfg = (over: any = {}) => ({
  get: async () => ({ default: [], tasks: {}, timeoutMs: 1000, anthropic: { serverFallback: true, ...over } }),
});
const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] }) as any;
const CREDS = { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 's' };

function make(create: any, vars: Record<string, string> = CREDS) {
  const p = new BedrockProvider(env(vars), cfg() as any);
  const beta = vi.fn();
  const factory = vi.fn(() => ({ messages: { create }, beta: { messages: { create: beta } } }) as any);
  p.clientFactory = factory;
  return { p, beta, factory };
}
const msg = (over: any = {}) => ({
  content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 4 }, ...over,
});
const user = (text: string): LlmMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const signal = new AbortController().signal;

describe('BedrockProvider', () => {
  it.each([
    [{}, false],
    [{ AWS_REGION: 'us-east-1' }, false],
    [{ AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 's' }, false],
    [CREDS, true],
    [{ BEDROCK_REGION: 'eu-west-1', AWS_PROFILE: 'p' }, true],
  ])('isConfigured %j -> %s', (vars, expected) => {
    expect(make(vi.fn(), vars as any).p.isConfigured()).toBe(expected);
  });

  it('passes region/credentials to the client factory and caches the client', async () => {
    const { p, factory } = make(vi.fn().mockResolvedValue(msg()), { ...CREDS, BEDROCK_REGION: 'eu-west-1' });
    await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal);
    await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledWith({ region: 'eu-west-1', accessKeyId: 'a', secretAccessKey: 's', sessionToken: undefined });
  });

  it('uses messages.create without the fallbacks beta even when serverFallback is on', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p, beta } = make(create);
    await p.generate({ task: 'page_classify', system: 'sys', messages: [user('x')] }, 'anthropic.claude-opus-5-5', signal);
    expect(beta).not.toHaveBeenCalled();
    const [params, opts] = create.mock.calls[0];
    expect(params).not.toHaveProperty('fallbacks');
    expect(params).not.toHaveProperty('betas');
    expect(params.model).toBe('anthropic.claude-opus-5-5');
    expect(params.output_config.effort).toBe('low');
    expect(opts.signal).toBe(signal);
  });

  it('round-trips a tool loop reusing Anthropic mapping, tagging providerState as bedrock', async () => {
    const content = [
      { type: 'thinking', thinking: 't', signature: 's' },
      { type: 'tool_use', id: 'tu1', name: 'fn', input: { q: 1 } },
    ];
    const create = vi.fn()
      .mockResolvedValueOnce(msg({ content, stop_reason: 'tool_use' }))
      .mockResolvedValueOnce(msg());
    const { p } = make(create);
    const first = await p.generate({ task: 'qa_agent', system: '', messages: [user('go')] }, 'm', signal);
    expect(first.provider).toBe('bedrock');
    expect(first.stopReason).toBe('tool_use');
    expect(first.toolCalls).toEqual([{ id: 'tu1', name: 'fn', args: { q: 1 } }]);
    expect(first.assistantMessage.providerState).toEqual({ provider: 'bedrock', data: content });

    const second = await p.generate({
      task: 'qa_agent', system: '',
      messages: [user('go'), first.assistantMessage, { role: 'user', parts: [{ type: 'tool_result', callId: 'tu1', name: 'fn', result: { ok: 1 } }] }],
    }, 'm', signal);
    expect(second.text).toBe('hi');
    const sent = create.mock.calls[1][0].messages;
    expect(sent[1].content).toBe(content);
    expect(sent[2].content).toEqual([{ type: 'tool_result', tool_use_id: 'tu1', content: '{"ok":1}' }]);
  });

  it('does not replay anthropic-tagged providerState (thinking signatures are provider-bound)', async () => {
    const create = vi.fn().mockResolvedValue(msg());
    const { p } = make(create);
    await p.generate({
      task: 'qa_agent', system: '',
      messages: [user('go'), { role: 'assistant', parts: [{ type: 'text', text: 'a' }], providerState: { provider: 'anthropic', data: [{ type: 'thinking' }] } }],
    }, 'm', signal);
    expect(create.mock.calls[0][0].messages[1].content).toEqual([{ type: 'text', text: 'a' }]);
  });

  it('maps errors like Anthropic and refusals', async () => {
    const h = new Headers({ 'retry-after': '2' });
    const { p } = make(vi.fn().mockRejectedValue(new Anthropic.RateLimitError(429, {}, 'rl', h)));
    const err = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err).toMatchObject({ kind: 'rate_limit', retryAfterMs: 2000 });
    const r = make(vi.fn().mockResolvedValue(msg({ stop_reason: 'refusal' })));
    await expect(r.p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal)).rejects.toMatchObject({ kind: 'refusal' });
  });

  it('listModels is static, Bedrock-form, and empty when unconfigured', async () => {
    expect((await make(vi.fn()).p.listModels()).map((m) => m.id)).toEqual([
      'anthropic.claude-opus-5-5', 'anthropic.claude-sonnet-5-5', 'anthropic.claude-haiku-5-5',
    ]);
    expect(await make(vi.fn(), {}).p.listModels()).toEqual([]);
  });

  it('has no embed()', () => {
    expect((make(vi.fn()).p as any).embed).toBeUndefined();
  });
});
