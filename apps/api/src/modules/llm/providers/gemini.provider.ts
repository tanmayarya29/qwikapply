import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ApiError, GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { Content, Part } from '@google/genai';
import {
  LlmError, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStopReason, ModelInfo,
} from '../llm.types';
import { ProviderCredentialResolver } from '../credential-resolver';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.6-flash';
/** Thinking counts towards the output limit, so a small default would cut answers short. */
const DEFAULT_MAX_OUTPUT_TOKENS = 32_768;
/** Verified live 2026-11-16: native output is 3072-d with no usage metadata. */
export const GEMINI_EMBED_MODEL = 'gemini-embedding-001';
/**
 * Truncated (Matryoshka) output size: matches OpenAI text-embedding-3-small (1536) so one pgvector
 * column/index (HNSW limit 2000) works for either provider. Vectors are L2-normalized because
 * truncated outputs are not unit length. Vectors from different models remain NOT comparable.
 */
export const GEMINI_EMBED_DIMENSIONS = 1536;
const SYNTHETIC_ID_PREFIX = 'gemini-call-';

// Fallback only: listModels() prefers the live list from the API. Verified live 2026-11-16.
const STATIC_MODELS: ModelInfo[] = [
  { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', provider: 'gemini', description: 'Default. Fast, balanced model for most tasks.' },
  { id: 'gemini-helium', name: 'Gemini Helium', provider: 'gemini', description: 'Default for scoring jobs.' },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', provider: 'gemini', description: 'Stands in when the default is used up.' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', provider: 'gemini', description: 'Cheapest and fastest; good for classification and selectors.' },
];

@Injectable()
export class GeminiProvider implements LlmProvider {
  readonly id = 'gemini';
  private readonly logger = new Logger(GeminiProvider.name);
  private clients = new Map<string, GoogleGenAI>();

  /** Overridable in tests. */
  clientFactory: (apiKey: string) => GoogleGenAI = (apiKey) =>
    // v1beta: the SDK's v1 default rejects systemInstruction ("Developer instruction is not enabled").
    new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });

  constructor(private readonly creds: ProviderCredentialResolver) {}

  isConfigured(): boolean {
    return !!this.creds.resolve('gemini');
  }

  private client(userId?: string): GoogleGenAI {
    const key = this.creds.resolve('gemini', userId);
    if (!key) throw new LlmError('auth', 'GEMINI_API_KEY not configured');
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
      const pager = await this.client().models.list({ config: { pageSize: 100 } });
      for await (const m of pager) {
        const rawId = (m.name ?? '').replace('models/', '');
        const lower = rawId.toLowerCase();
        const supportsText = m.supportedActions?.includes('generateContent');
        const excluded = ['tts', 'audio', 'voice', 'bidi', 'gemma', 'robotics', 'aqa', 'embedding', 'imagen'].some((s) => lower.includes(s));
        if (supportsText && lower.startsWith('gemini-') && !excluded) {
          out.push({ id: rawId, name: m.displayName || rawId, provider: 'gemini', description: m.description });
        }
      }
      if (out.length > 0) return out;
    } catch (err: any) {
      this.logger.warn(`models.list failed, using static list: ${err?.message}`);
    }
    return STATIC_MODELS;
  }

  async embed(texts: string[], model: string, signal: AbortSignal) {
    let res;
    try {
      res = await this.client().models.embedContent({
        model,
        contents: texts,
        config: { outputDimensionality: GEMINI_EMBED_DIMENSIONS, abortSignal: signal },
      });
    } catch (err) {
      throw this.mapError(err);
    }
    const embeddings = res.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new LlmError('server', `Gemini returned ${embeddings.length} embeddings for ${texts.length} inputs`);
    }
    const vectors = embeddings.map((e) => l2Normalize(e.values ?? []));
    return { vectors, model };
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    const config: Record<string, unknown> = {
      systemInstruction: req.system,
      maxOutputTokens: req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      // It thinks at length unless told otherwise, which is slow for scoring a batch of jobs.
      ...(model === 'gemini-helium' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } } : {}),
      abortSignal: signal,
    };
    if (req.tools?.length) {
      config.tools = [{
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parametersJsonSchema: t.parameters,
        })),
      }];
    }
    if (req.jsonSchema) {
      config.responseMimeType = 'application/json';
      config.responseJsonSchema = req.jsonSchema;
    }

    let result;
    try {
      result = await this.client(req.userId).models.generateContent({
        model,
        contents: this.toContents(req.messages),
        config,
      });
    } catch (err) {
      throw this.mapError(err);
    }

    const candidate = result.candidates?.[0];
    const usage = {
      inputTokens: result.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: (result.usageMetadata?.candidatesTokenCount ?? 0) + (result.usageMetadata?.thoughtsTokenCount ?? 0),
    };
    if (!candidate) {
      if ((result as any).promptFeedback?.blockReason) {
        throw new LlmError('refusal', `Prompt blocked: ${(result as any).promptFeedback.blockReason}`);
      }
      return {
        text: '', toolCalls: [], stopReason: 'end', usage, provider: 'gemini', model,
        assistantMessage: { role: 'assistant', parts: [] },
      };
    }

    const rawParts: Part[] = candidate.content?.parts ?? [];
    const text = rawParts.filter((p) => p.text && !p.thought).map((p) => p.text as string).join('');
    const toolCalls = rawParts
      .filter((p) => p.functionCall)
      .map((p) => ({
        id: p.functionCall!.id || `${SYNTHETIC_ID_PREFIX}${randomUUID()}`,
        name: p.functionCall!.name ?? '',
        args: (p.functionCall!.args ?? {}) as Record<string, unknown>,
      }));

    const finish = String(candidate.finishReason ?? 'STOP');
    let stopReason: LlmStopReason = toolCalls.length ? 'tool_use' : 'end';
    if (finish === 'MAX_TOKENS') stopReason = 'max_tokens';
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(finish) && !text && !toolCalls.length) {
      throw new LlmError('refusal', `Gemini blocked the response (${finish})`);
    }

    return {
      text, toolCalls, stopReason, usage, provider: 'gemini', model,
      assistantMessage: {
        role: 'assistant',
        parts: [
          ...(text ? [{ type: 'text' as const, text }] : []),
          ...toolCalls.map((c) => ({ type: 'tool_call' as const, id: c.id, name: c.name, args: c.args })),
        ],
        // Raw parts carry thought signatures; echo them back verbatim.
        providerState: { provider: 'gemini', data: rawParts },
      },
    };
  }

  // ---- mapping -------------------------------------------------------

  toContents(messages: LlmMessage[]): Content[] {
    return messages.map((m): Content => {
      if (m.role === 'assistant') {
        if (m.providerState?.provider === 'gemini' && Array.isArray(m.providerState.data) && m.providerState.data.length) {
          return { role: 'model', parts: m.providerState.data as Part[] };
        }
        // A call another model made has no signature. Gemini refuses those unless told to skip the check, on the first call.
        const parts: Part[] = [];
        for (const p of m.parts) {
          if (p.type === 'text' && p.text) parts.push({ text: p.text });
          else if (p.type === 'tool_call') {
            parts.push({
              functionCall: {
                name: p.name,
                args: p.args,
                ...(p.id.startsWith(SYNTHETIC_ID_PREFIX) ? {} : { id: p.id }),
              },
              ...(parts.some((x) => x.functionCall) ? {} : { thoughtSignature: 'skip_thought_signature_validator' }),
            });
          }
        }
        if (!parts.length) parts.push({ text: '(no content)' });
        return { role: 'model', parts };
      }
      const parts: Part[] = [];
      for (const p of m.parts) {
        if (p.type === 'tool_result') {
          const body = p.isError
            ? { error: typeof p.result === 'string' ? p.result : JSON.stringify(p.result) }
            : p.result && typeof p.result === 'object' && !Array.isArray(p.result)
              ? (p.result as Record<string, unknown>)
              : { output: p.result ?? null };
          parts.push({
            functionResponse: {
              name: p.name,
              response: body,
              ...(p.callId.startsWith(SYNTHETIC_ID_PREFIX) ? {} : { id: p.callId }),
            },
          });
        } else if (p.type === 'text') {
          parts.push({ text: p.text });
        }
      }
      if (!parts.length) parts.push({ text: '(no content)' });
      return { role: 'user', parts };
    });
  }

  mapError(err: unknown): LlmError {
    if (err instanceof LlmError) return err;
    const e = err as any;
    const msg: string = e?.message ?? String(err);
    if (e?.name === 'AbortError' || e?.name === 'APIUserAbortError' || /aborted/i.test(e?.message ?? '') && !(err instanceof ApiError)) {
      return new LlmError('timeout', msg, undefined, err);
    }
    if (err instanceof ApiError) {
      const status = err.status;
      if (status === 429) return new LlmError('rate_limit', msg, parseRetryDelayMs(msg), err);
      // Gemini reports a bad API key as 400 INVALID_ARGUMENT with reason API_KEY_INVALID.
      if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/.test(msg)) {
        return new LlmError('auth', msg, undefined, err);
      }
      if (status === 408 || status === 504) return new LlmError('timeout', msg, undefined, err);
      if (status >= 500) return new LlmError('server', msg, undefined, err);
      return new LlmError('bad_request', msg, undefined, err);
    }
    return new LlmError('network', msg, undefined, err);
  }
}

/** Parses "Please retry in 37.5s" and `"retryDelay": "37s"` forms. */
export function parseRetryDelayMs(msg: string): number | undefined {
  const m = msg.match(/retry in ([\d.]+)\s*s/i) ?? msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
  return m ? Math.ceil(parseFloat(m[1]) * 1000) : undefined;
}

function l2Normalize(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return norm > 0 ? v.map((x) => x / norm) : v;
}
