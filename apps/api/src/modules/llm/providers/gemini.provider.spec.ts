import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@google/genai';
import { GeminiProvider, parseRetryDelayMs } from './gemini.provider';
import { LlmError, LlmMessage } from '../llm.types';

function make(generateContent: any) {
  const p = new GeminiProvider({ resolve: () => 'key' } as any);
  p.clientFactory = () => ({ models: { generateContent } }) as any;
  return p;
}
const user = (text: string): LlmMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const signal = new AbortController().signal;

describe('GeminiProvider', () => {
  it('sends JSON config with raw schema fields and no sampling settings, which newer models refuse', async () => {
    const gc = vi.fn().mockResolvedValue({
      candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 6 },
    });
    const schema = { type: 'object', properties: { a: { type: 'number' } } };
    const r = await make(gc).generate({ task: 'jd_analysis', system: 'sys', messages: [user('x')], jsonSchema: schema }, 'gemini-2.5-flash', signal);
    const arg = gc.mock.calls[0][0];
    expect(arg.model).toBe('gemini-2.5-flash');
    expect(arg.config).toMatchObject({
      systemInstruction: 'sys', maxOutputTokens: 32_768,
      responseMimeType: 'application/json', responseJsonSchema: schema, abortSignal: signal,
    });
    expect(arg.config).not.toHaveProperty('temperature');
    expect(arg.config).not.toHaveProperty('thinkingConfig');
    expect(r.text).toBe('{"a":1}');
    expect(r.usage).toEqual({ inputTokens: 5, outputTokens: 6 });
  });

  it('declares tools with parametersJsonSchema and synthesizes call ids', async () => {
    const parts = [
      { text: 'thinking', thought: true, thoughtSignature: 'sig' },
      { functionCall: { name: 'a', args: { q: 1 } }, thoughtSignature: 's2' },
      { functionCall: { name: 'b', args: {}, id: 'api-id' } },
    ];
    const gc = vi.fn().mockResolvedValue({ candidates: [{ content: { parts }, finishReason: 'STOP' }] });
    const params = { type: 'object', properties: { q: { type: 'number' } } };
    const r = await make(gc).generate(
      { task: 'qa_agent', system: '', messages: [user('x')], tools: [{ name: 'a', description: 'd', parameters: params }] },
      'm', signal,
    );
    const cfg = gc.mock.calls[0][0].config;
    expect(cfg.tools[0].functionDeclarations[0]).toEqual({ name: 'a', description: 'd', parametersJsonSchema: params });
    expect(cfg).not.toHaveProperty('responseMimeType');
    expect(r.stopReason).toBe('tool_use');
    expect(r.text).toBe('');
    expect(r.toolCalls[0].id).toMatch(/^gemini-call-/);
    expect(r.toolCalls[1].id).toBe('api-id');
    expect(r.assistantMessage.providerState).toEqual({ provider: 'gemini', data: parts });
  });

  it('replays raw parts and maps tool_results to functionResponse', () => {
    const p = make(vi.fn());
    const raw = [{ functionCall: { name: 'a', args: {} }, thoughtSignature: 'sig' }];
    const contents = p.toContents([
      user('go'),
      { role: 'assistant', parts: [{ type: 'tool_call', id: 'gemini-call-1', name: 'a', args: {} }], providerState: { provider: 'gemini', data: raw } },
      {
        role: 'user',
        parts: [
          { type: 'tool_result', callId: 'gemini-call-1', name: 'a', result: { ok: true } },
          { type: 'tool_result', callId: 'real-id', name: 'b', result: [1, 2] },
        ],
      },
    ]);
    expect(contents[1]).toEqual({ role: 'model', parts: raw });
    expect(contents[2].parts).toEqual([
      { functionResponse: { name: 'a', response: { ok: true } } },
      { functionResponse: { name: 'b', response: { output: [1, 2] }, id: 'real-id' } },
    ]);
  });

  it('rebuilds functionCall parts from neutral parts after provider switch', () => {
    const p = make(vi.fn());
    const contents = p.toContents([
      { role: 'assistant', parts: [{ type: 'tool_call', id: 'toolu_1', name: 'a', args: { x: 1 } }, { type: 'tool_call', id: 'toolu_2', name: 'b', args: {} }], providerState: { provider: 'anthropic', data: [] } },
    ]);
    expect(contents[0]).toEqual({
      role: 'model',
      parts: [
        // Without a signature on the first call, Gemini refuses the whole request.
        { functionCall: { name: 'a', args: { x: 1 }, id: 'toolu_1' }, thoughtSignature: 'skip_thought_signature_validator' },
        { functionCall: { name: 'b', args: {}, id: 'toolu_2' } },
      ],
    });
  });

  it('maps errors', async () => {
    const mk = (status: number, message: string) => new ApiError({ status, message });
    const run = (e: any) => make(vi.fn().mockRejectedValue(e)).generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((x) => x);
    const rl = await run(mk(429, 'quota. Please retry in 12.5s.'));
    expect(rl).toBeInstanceOf(LlmError);
    expect([rl.kind, rl.retryAfterMs]).toEqual(['rate_limit', 12500]);
    expect((await run(mk(503, 'down'))).kind).toBe('server');
    expect((await run(mk(400, 'bad'))).kind).toBe('bad_request');
    expect((await run(mk(403, 'no'))).kind).toBe('auth');
    expect((await run(mk(400, '{"error":{"message":"API key not valid.","details":[{"reason":"API_KEY_INVALID"}]}}'))).kind).toBe('auth');
    const abort = new Error('This operation was aborted');
    abort.name = 'AbortError';
    expect((await run(abort)).kind).toBe('timeout');
  });

  it('parses retry delays', () => {
    expect(parseRetryDelayMs('Please retry in 2s')).toBe(2000);
    expect(parseRetryDelayMs('{"retryDelay":"37s"}')).toBe(37000);
    expect(parseRetryDelayMs('nothing')).toBeUndefined();
  });

  it('throws refusal on safety block without content', async () => {
    const gc = vi.fn().mockResolvedValue({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] });
    const err = await make(gc).generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
    expect(err.kind).toBe('refusal');
  });

  it('embed requests 1536 dims with the abort signal and L2-normalizes', async () => {
    const embedContent = vi.fn().mockResolvedValue({ embeddings: [{ values: [3, 4] }, { values: [0, 0] }] });
    const p = new GeminiProvider({ resolve: () => 'key' } as any);
    p.clientFactory = () => ({ models: { embedContent } }) as any;
    const r = await p.embed(['a', 'b'], 'gemini-embedding-001', signal);
    expect(embedContent.mock.calls[0][0]).toMatchObject({
      model: 'gemini-embedding-001', contents: ['a', 'b'], config: { outputDimensionality: 1536, abortSignal: signal },
    });
    expect(r.vectors).toEqual([[0.6, 0.8], [0, 0]]);
  });

  it('embed maps errors and rejects count mismatches', async () => {
    const p = new GeminiProvider({ resolve: () => 'key' } as any);
    p.clientFactory = () => ({ models: { embedContent: vi.fn().mockResolvedValue({ embeddings: [] }) } }) as any;
    await expect(p.embed(['a'], 'm', signal)).rejects.toBeInstanceOf(LlmError);
    const p2 = new GeminiProvider({ resolve: () => 'key' } as any);
    p2.clientFactory = () => ({ models: { embedContent: vi.fn().mockRejectedValue(new ApiError({ message: 'q', status: 429 })) } }) as any;
    await expect(p2.embed(['a'], 'm', signal)).rejects.toMatchObject({ kind: 'rate_limit' });
  });
});
