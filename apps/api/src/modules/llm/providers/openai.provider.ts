import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import {
  LlmError, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStopReason, ModelInfo,
} from '../llm.types';
import { ProviderCredentialResolver } from '../credential-resolver';
import { retryAfterMs } from './anthropic-mapping';
import { openAiResponseFormat } from './openai-schema';

export const OPENAI_DEFAULT_MODEL = 'gpt-5-mini';
export const OPENAI_EMBED_MODEL = 'text-embedding-3-small';

// Fallback only: listModels() prefers the live list from the API.
const STATIC_MODELS: ModelInfo[] = [
  { id: 'gpt-5-mini', name: 'gpt-5-mini', provider: 'openai', description: 'Default. Fast, cost-efficient model.' },
  { id: 'gpt-5', name: 'gpt-5', provider: 'openai' },
];

const CHAT_MODEL = /^(gpt-|o\d|chatgpt-)/;
const NON_CHAT = /(embedding|tts|whisper|transcribe|audio|realtime|image|dall-e|moderation|search|instruct|codex|diarize)/;

/** Uses the Chat Completions API (`client.chat.completions.create`), non-streaming. */
@Injectable()
export class OpenAiProvider implements LlmProvider {
  readonly id: string = 'openai';
  protected readonly logger = new Logger(OpenAiProvider.name);
  private clients = new Map<string, OpenAI>();

  /** Overridable in tests. Router owns retries, so the SDK never retries. */
  clientFactory: (apiKey: string) => OpenAI = (apiKey) => new OpenAI({ apiKey, maxRetries: 0 });

  constructor(protected readonly creds: ProviderCredentialResolver) {}

  isConfigured(): boolean {
    return !!this.creds.resolve(this.id);
  }

  protected client(userId?: string): OpenAI {
    const key = this.creds.resolve(this.id, userId);
    if (!key) throw new LlmError('auth', `No ${this.id} key configured`);
    let c = this.clients.get(key);
    if (!c) {
      c = this.clientFactory(key);
      this.clients.set(key, c);
    }
    return c;
  }

  async listModels(): Promise<ModelInfo[]> {
    if (!this.isConfigured()) return [];
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client().models.list()) {
        if (CHAT_MODEL.test(m.id) && !NON_CHAT.test(m.id)) out.push({ id: m.id, name: m.id, provider: 'openai' });
      }
      if (out.length > 0) return out.sort((a, b) => a.id.localeCompare(b.id));
    } catch (err: any) {
      this.logger.warn(`models.list failed, using static list: ${err?.message}`);
    }
    return STATIC_MODELS;
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    const params: ChatCompletionCreateParamsNonStreaming = {
      model,
      messages: this.toOpenAiMessages(req.system, req.messages),
      max_completion_tokens: req.maxTokens ?? 16000,
    };
    if (req.tools?.length) {
      params.tools = req.tools.map((t) => ({
        type: 'function' as const,
        function: { name: t.name, description: t.description, parameters: { type: 'object', ...t.parameters } },
      }));
      params.tool_choice = 'auto';
    }
    if (req.jsonSchema) params.response_format = openAiResponseFormat(req.jsonSchema);
    this.adjust(params, req);

    let completion: ChatCompletion;
    try {
      completion = await this.client(req.userId).chat.completions.create(params, { signal });
    } catch (err) {
      throw this.mapError(err);
    }
    return this.fromCompletion(completion, model);
  }

  /** For services that speak the same language with other limits. */
  protected adjust(_params: ChatCompletionCreateParamsNonStreaming, _req: LlmRequest): void {}

  async embed(texts: string[], model: string, signal: AbortSignal) {
    let res;
    try {
      res = await this.client().embeddings.create({ model, input: texts, encoding_format: 'float' }, { signal });
    } catch (err) {
      throw this.mapError(err);
    }
    const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    return { vectors, model, usage: { inputTokens: res.usage?.prompt_tokens ?? 0 } };
  }

  // ---- mapping -------------------------------------------------------

  toOpenAiMessages(system: string, messages: LlmMessage[]): ChatCompletionMessageParam[] {
    const out: ChatCompletionMessageParam[] = [];
    if (system) out.push({ role: 'system', content: system });
    for (const m of messages) {
      if (m.role === 'assistant') {
        const text = m.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('');
        const calls = m.parts.filter((p) => p.type === 'tool_call') as Extract<LlmMessage['parts'][number], { type: 'tool_call' }>[];
        out.push({
          role: 'assistant',
          content: text || (calls.length ? null : '(no content)'),
          ...(calls.length
            ? {
              tool_calls: calls.map((c) => ({
                id: c.id,
                type: 'function' as const,
                function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
              })),
            }
            : {}),
        });
        continue;
      }
      // user: tool results must directly follow the assistant tool_calls, so emit them first.
      const texts: string[] = [];
      for (const p of m.parts) {
        if (p.type === 'tool_result') {
          const body = typeof p.result === 'string' ? p.result : JSON.stringify(p.result ?? null);
          out.push({ role: 'tool', tool_call_id: p.callId, content: p.isError ? `Error: ${body}` : body });
        } else if (p.type === 'text') {
          texts.push(p.text);
        }
      }
      const hasResults = m.parts.some((p) => p.type === 'tool_result');
      if (texts.length || !hasResults) out.push({ role: 'user', content: texts.join('\n') || '(no content)' });
    }
    return out;
  }

  private fromCompletion(completion: ChatCompletion, model: string): LlmResponse {
    const choice = completion.choices?.[0];
    const usage = {
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
    };
    if (!choice) {
      return { text: '', toolCalls: [], stopReason: 'end', usage, provider: this.id, model, assistantMessage: { role: 'assistant', parts: [] } };
    }
    const message = choice.message;
    if (message.refusal) throw new LlmError('refusal', `Model ${model} refused: ${message.refusal.slice(0, 200)}`);
    if (choice.finish_reason === 'content_filter') {
      throw new LlmError('refusal', `Model ${model} response blocked by content filter`);
    }

    const text = message.content ?? '';
    const toolCalls = (message.tool_calls ?? [])
      .filter((c) => c.type === 'function')
      .map((c) => {
        const fn = (c as { function: { name: string; arguments: string } }).function;
        let args: Record<string, unknown> = {};
        try {
          const parsed = fn.arguments ? JSON.parse(fn.arguments) : {};
          if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
        } catch {
          this.logger.warn(`Tool call ${fn.name} returned unparseable arguments`);
        }
        return { id: c.id, name: fn.name, args };
      });

    return {
      text,
      toolCalls,
      stopReason: this.mapFinish(choice.finish_reason, toolCalls.length > 0),
      usage,
      provider: this.id,
      model,
      assistantMessage: {
        role: 'assistant',
        parts: [
          ...(text ? [{ type: 'text' as const, text }] : []),
          ...toolCalls.map((c) => ({ type: 'tool_call' as const, id: c.id, name: c.name, args: c.args })),
        ],
      },
    };
  }

  private mapFinish(reason: string | null | undefined, hasToolCalls: boolean): LlmStopReason {
    switch (reason) {
      case 'tool_calls':
      case 'function_call': return 'tool_use';
      case 'length': return 'max_tokens';
      case 'content_filter': return 'refusal';
      default: return hasToolCalls ? 'tool_use' : 'end'; // stop, null
    }
  }

  mapError(err: unknown): LlmError {
    if (err instanceof LlmError) return err;
    const msg = (err as any)?.message ?? String(err);
    if (err instanceof OpenAI.APIUserAbortError || err instanceof OpenAI.APIConnectionTimeoutError) {
      return new LlmError('timeout', msg, undefined, err);
    }
    if (err instanceof OpenAI.APIConnectionError) return new LlmError('network', msg, undefined, err);
    if (err instanceof OpenAI.APIError) {
      const status = err.status ?? 0;
      if (status === 429) return new LlmError('rate_limit', msg, retryAfterMs(err.headers), err);
      if (status === 401 || status === 403) return new LlmError('auth', msg, undefined, err);
      if (status === 408 || status === 504) return new LlmError('timeout', msg, undefined, err);
      if (status >= 500) return new LlmError('server', msg, retryAfterMs(err.headers), err);
      return new LlmError('bad_request', msg, undefined, err);
    }
    return new LlmError('network', msg, undefined, err);
  }
}
