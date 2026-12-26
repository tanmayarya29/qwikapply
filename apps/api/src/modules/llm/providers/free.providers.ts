import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { ProviderCredentialResolver } from '../credential-resolver';
import { LlmError, ModelInfo } from '../llm.types';
import { OpenAiProvider } from './openai.provider';

const LIST_MS = 5000;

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

  constructor(creds: ProviderCredentialResolver) { super(creds); }

  override async listModels(): Promise<ModelInfo[]> {
    const { data } = await this.client().models.list({ timeout: LIST_MS });
    return data.filter((m) => !/whisper|tts|guard|orpheus|safeguard/i.test(m.id)).map((m) => ({ id: m.id, name: m.id, provider: this.id }));
  }

  /** The free plan counts the room asked for against its limit of 8,000 tokens a minute, so little is asked for. */
  protected override adjust(params: ChatCompletionCreateParamsNonStreaming): void {
    params.max_completion_tokens = Math.min(params.max_completion_tokens ?? 3000, 3000);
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

export const isFree = (model: string) => model === 'openrouter/free' || model.endsWith(':free');
