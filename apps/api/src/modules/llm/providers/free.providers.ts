import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { ProviderCredentialResolver } from '../credential-resolver';
import { LlmError, LlmRequest, LlmResponse, ModelInfo } from '../llm.types';
import { OpenAiProvider } from './openai.provider';

const LIST_MS = 5000;
const MOST_ANSWER_TOKENS = 3000;
/** A form's answers fit in this; a whole resume, written through a tool, needs the full room. */
const LEAST_ANSWER_TOKENS = 1500;

/** Free services that speak OpenAI's language. Off until the owner of this computer switches them on, with their own key. */
abstract class FreeProvider extends OpenAiProvider {
  abstract override readonly id: 'groq' | 'openrouter';
  protected abstract readonly base: string;

  constructor(creds: ProviderCredentialResolver) {
    super(creds);
    this.clientFactory = (apiKey) => new OpenAI({ apiKey, baseURL: this.base, organization: null, project: null, maxRetries: 0 });
  }

  override isConfigured(): boolean {
    return this.creds.mayUse(this.id) && super.isConfigured();
  }
}

@Injectable()
export class GroqProvider extends FreeProvider {
  override readonly id = 'groq';
  protected readonly base = 'https://api.groq.com/openai/v1';

  /** Tokens a minute that a model takes on this key's plan, as Groq itself said when it refused a request. */
  private readonly perMinute = new Map<string, number>();

  constructor(creds: ProviderCredentialResolver) { super(creds); }

  /** What is left for the answer. Groq counts question and answer together, and refuses outright what can never fit. */
  private room(req: LlmRequest, model: string): number {
    const limit = this.perMinute.get(model);
    return limit === undefined ? Infinity : limit - inputTokens(req);
  }

  fits(req: LlmRequest, model: string): boolean {
    return this.room(req, model) >= (req.tools?.length ? MOST_ANSWER_TOKENS : LEAST_ANSWER_TOKENS);
  }

  override async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    try {
      return await super.generate(req, model, signal);
    } catch (err) {
      const limit = err instanceof LlmError ? /tokens per minute \(TPM\): Limit (\d+)/i.exec(err.message)?.[1] : undefined;
      if (!limit) throw err;
      const known = this.perMinute.has(model);
      this.perMinute.set(model, Number(limit));
      // The first refusal teaches the limit: ask once more with less room for the answer, if that is enough.
      if (known || (err as LlmError).kind !== 'bad_request' || !this.fits(req, model)) throw err;
      return super.generate(req, model, signal);
    }
  }

  override async listModels(): Promise<ModelInfo[]> {
    const { data } = await this.client().models.list({ timeout: LIST_MS });
    return data.filter((m) => !/whisper|tts|guard|orpheus|safeguard/i.test(m.id)).map((m) => ({ id: m.id, name: m.id, provider: this.id }));
  }

  /** The room asked for counts against the limit a minute, so little is asked for. */
  protected override adjust(params: ChatCompletionCreateParamsNonStreaming, req: LlmRequest): void {
    params.max_completion_tokens = Math.max(1, Math.min(params.max_completion_tokens ?? MOST_ANSWER_TOKENS, MOST_ANSWER_TOKENS, this.room(req, params.model)));
    if (params.model.includes('gpt-oss')) params.reasoning_effort = 'low';
  }
}

@Injectable()
export class OpenRouterProvider extends FreeProvider {
  override readonly id = 'openrouter';
  protected readonly base = 'https://openrouter.ai/api/v1';

  constructor(creds: ProviderCredentialResolver) { super(creds); }

  /** Free ones only: nothing here may cost money without a word. */
  override async listModels(): Promise<ModelInfo[]> {
    const { data } = await this.client().models.list({ timeout: LIST_MS });
    const free = data.filter((m) => isFree(m.id)).map((m) => ({ id: m.id, name: m.id, provider: this.id }));
    return [{ id: 'openrouter/free', name: 'Any free model', provider: this.id }, ...free.filter((m) => m.id !== 'openrouter/free')];
  }

  /** Only companies that say they do not keep or train on what they are sent. */
  protected override adjust(params: ChatCompletionCreateParamsNonStreaming): void {
    if (!isFree(params.model)) throw new LlmError('bad_request', `${params.model} is not free`);
    params.max_completion_tokens = Math.min(params.max_completion_tokens ?? 8000, 8000);
    Object.assign(params, { provider: { data_collection: 'deny' } });
  }
}

/** About how many tokens a request holds: English runs at about four characters a token, JSON at fewer. */
const inputTokens = (req: LlmRequest) => Math.ceil(JSON.stringify([req.system, req.messages.map((m) => m.parts), req.tools ?? [], req.jsonSchema ?? {}]).length / 3.7);

export const isFree = (model: string) => model === 'openrouter/free' || model.endsWith(':free');
