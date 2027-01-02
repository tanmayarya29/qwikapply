import { describe, expect, it, vi } from 'vitest';
import OpenAI from 'openai';
import { OpenAiProvider } from './openai.provider';
import { openAiResponseFormat, toOpenAiStrictSchema } from './openai-schema';
import { LlmError, LlmMessage } from '../llm.types';

function make(create: any, extra: any = {}) {
  const p = new OpenAiProvider({ resolve: () => 'key' } as any);
  const fake = { chat: { completions: { create } }, ...extra };
  p.clientFactory = () => fake as any;
  return { p, fake };
}
const completion = (over: any = {}, msgOver: any = {}) => ({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'hi', refusal: null, ...msgOver }, ...over }],
  usage: { prompt_tokens: 3, completion_tokens: 4 },
});
const user = (text: string): LlmMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const signal = new AbortController().signal;

describe('OpenAiProvider', () => {
  it('builds request: max_completion_tokens, function tools, signal, no sampling params', async () => {
    const create = vi.fn().mockResolvedValue(completion());
    const { p } = make(create);
    await p.generate(
      { task: 'qa_agent', system: 'sys', messages: [user('x')], maxTokens: 99, tools: [{ name: 't', description: 'd', parameters: { type: 'object', properties: { a: { type: 'string' } } } }] },
      'gpt-5-mini', signal,
    );
    const [params, opts] = create.mock.calls[0];
    expect(params.model).toBe('gpt-5-mini');
    expect(params.max_completion_tokens).toBe(99);
    expect(params).not.toHaveProperty('max_tokens');
    expect(params).not.toHaveProperty('temperature');
    expect(params.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(params.tools[0]).toEqual({ type: 'function', function: { name: 't', description: 'd', parameters: { type: 'object', properties: { a: { type: 'string' } } } } });
    expect(opts.signal).toBe(signal);
  });

  it('maps assistant tool_calls and tool results to role "tool" before user text', () => {
    const { p } = make(vi.fn());
    const out = p.toOpenAiMessages('', [
      user('go'),
      { role: 'assistant', parts: [{ type: 'text', text: 'ok' }, { type: 'tool_call', id: 'c1', name: 'n', args: { x: 1 } }, { type: 'tool_call', id: 'c2', name: 'm', args: {} }] },
      {
        role: 'user',
        parts: [
          { type: 'text', text: 'extra' },
          { type: 'tool_result', callId: 'c1', name: 'n', result: { ok: 1 } },
          { type: 'tool_result', callId: 'c2', name: 'm', result: 'bad', isError: true },
        ],
      },
    ]);
    expect(out).toEqual([
      { role: 'user', content: 'go' },
      {
        role: 'assistant', content: 'ok',
        tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'n', arguments: '{"x":1}' } },
          { id: 'c2', type: 'function', function: { name: 'm', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'c1', content: '{"ok":1}' },
      { role: 'tool', tool_call_id: 'c2', content: 'Error: bad' },
      { role: 'user', content: 'extra' },
    ]);
  });

  it('assistant with only tool calls has null content', () => {
    const { p } = make(vi.fn());
    const out = p.toOpenAiMessages('s', [{ role: 'assistant', parts: [{ type: 'tool_call', id: 'c', name: 'n', args: {} }] }]);
    expect(out[1]).toMatchObject({ role: 'assistant', content: null });
  });

  it('maps response tool calls, usage and finish_reason tool_calls', async () => {
    const create = vi.fn().mockResolvedValue(completion(
      { finish_reason: 'tool_calls' },
      { content: null, tool_calls: [{ id: 'x1', type: 'function', function: { name: 'fn', arguments: '{"q":1}' } }] },
    ));
    const { p } = make(create);
    const r = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal);
    expect(r.stopReason).toBe('tool_use');
    expect(r.toolCalls).toEqual([{ id: 'x1', name: 'fn', args: { q: 1 } }]);
    expect(r.usage).toEqual({ inputTokens: 3, outputTokens: 4 });
    expect(r.assistantMessage.parts).toEqual([{ type: 'tool_call', id: 'x1', name: 'fn', args: { q: 1 } }]);
  });

  it.each([['stop', 'end'], ['length', 'max_tokens']])('maps finish_reason %s', async (fr, expected) => {
    const { p } = make(vi.fn().mockResolvedValue(completion({ finish_reason: fr })));
    expect((await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal)).stopReason).toBe(expected);
  });

  it('throws refusal for content_filter and message.refusal', async () => {
    for (const c of [completion({ finish_reason: 'content_filter' }), completion({}, { content: null, refusal: 'no' })]) {
      const { p } = make(vi.fn().mockResolvedValue(c));
      const err = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect(err.kind).toBe('refusal');
      expect(err.retryable).toBe(false);
    }
  });

  it('sends strict json_schema for compatible schemas', async () => {
    const create = vi.fn().mockResolvedValue(completion());
    const { p } = make(create);
    const schema = { type: 'object', properties: { a: { type: 'string', maxLength: 3 } }, required: ['a'] };
    await p.generate({ task: 'jd_analysis', system: '', messages: [user('x')], jsonSchema: schema }, 'm', signal);
    const rf = create.mock.calls[0][0].response_format;
    expect(rf.type).toBe('json_schema');
    expect(rf.json_schema.strict).toBe(true);
    expect(rf.json_schema.schema).toEqual({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false });
  });

  describe('strict schema helper', () => {
    it('closes nested objects when all properties are required', () => {
      const out = toOpenAiStrictSchema({
        type: 'object', required: ['l'],
        properties: { l: { type: 'array', items: { type: 'object', properties: { b: { type: 'number' } }, required: ['b'] } } },
      });
      expect(out).toMatchObject({ additionalProperties: false, properties: { l: { items: { additionalProperties: false } } } });
    });
    it.each([
      ['optional property', { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a'] }],
      ['free-form object', { type: 'object', properties: { m: { type: 'object' } }, required: ['m'] }],
      ['additionalProperties map', { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: { type: 'string' } }],
      ['non-object root', { type: 'array', items: { type: 'string' } }],
    ])('returns null for %s and falls back to strict:false', (_n, schema) => {
      expect(toOpenAiStrictSchema(schema as any)).toBeNull();
      const rf = openAiResponseFormat(schema as any);
      expect(rf.json_schema.strict).toBe(false);
      expect(rf.json_schema.schema).toBe(schema);
    });
  });

  describe('error mapping', () => {
    const h = (o: Record<string, string>) => new Headers(o);
    const cases: Array<[string, any, string, number?]> = [
      ['429', new OpenAI.RateLimitError(429, {}, 'rl', h({ 'retry-after': '7' })), 'rate_limit', 7000],
      ['401', new OpenAI.AuthenticationError(401, {}, 'a', h({})), 'auth'],
      ['403', new OpenAI.PermissionDeniedError(403, {}, 'a', h({})), 'auth'],
      ['400', new OpenAI.BadRequestError(400, {}, 'b', h({})), 'bad_request'],
      ['404', new OpenAI.NotFoundError(404, {}, 'b', h({})), 'bad_request'],
      ['422', new OpenAI.UnprocessableEntityError(422, {}, 'b', h({})), 'bad_request'],
      ['500', new OpenAI.InternalServerError(500, {}, 's', h({})), 'server'],
      ['timeout', new OpenAI.APIConnectionTimeoutError(), 'timeout'],
      ['abort', new OpenAI.APIUserAbortError(), 'timeout'],
      ['conn', new OpenAI.APIConnectionError({ message: 'c' }), 'network'],
    ];
    it.each(cases)('%s', async (_n, sdkErr, kind, retryAfter) => {
      const { p } = make(vi.fn().mockRejectedValue(sdkErr));
      const err = await p.generate({ task: 'qa_agent', system: '', messages: [user('x')] }, 'm', signal).catch((e) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect(err.kind).toBe(kind);
      expect(err.retryAfterMs).toBe(retryAfter);
    });
  });

  it('listModels filters to chat models and falls back to static list', async () => {
    async function* list() {
      for (const id of ['gpt-5', 'o3', 'text-embedding-3-small', 'whisper-1', 'gpt-4o-mini-tts', 'dall-e-3']) yield { id };
    }
    const { p } = make(vi.fn(), { models: { list } });
    expect((await p.listModels()).map((m) => m.id)).toEqual(['gpt-5', 'o3']);
    const bad = make(vi.fn(), { models: { list: () => { throw new Error('boom'); } } });
    expect((await bad.p.listModels()).map((m) => m.id)).toContain('gpt-5-mini');
  });

  it('embed sorts by index and reports usage', async () => {
    const embeddings = { create: vi.fn().mockResolvedValue({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }], usage: { prompt_tokens: 7 } }) };
    const { p } = make(vi.fn(), { embeddings });
    const r = await p.embed(['a', 'b'], 'text-embedding-3-small', signal);
    expect(r).toEqual({ vectors: [[1], [2]], model: 'text-embedding-3-small', usage: { inputTokens: 7 } });
    expect(embeddings.create.mock.calls[0][0]).toMatchObject({ model: 'text-embedding-3-small', input: ['a', 'b'] });
  });
});

describe('values that may be empty', () => {
  it('are written the way OpenAI and Groq understand', () => {
    const strict = toOpenAiStrictSchema({ type: 'object', properties: { a: { type: 'string', nullable: true }, b: { type: 'string', enum: ['x'], nullable: true } }, required: ['a', 'b'] })!;
    expect(strict.properties).toEqual({ a: { type: ['string', 'null'] }, b: { type: ['string', 'null'], enum: ['x', null] } });
  });
});
