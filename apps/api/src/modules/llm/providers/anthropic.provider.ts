import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { LlmError, LlmMessage, LlmProvider, LlmRequest, LlmResponse, ModelInfo } from '../llm.types';
import { ProviderCredentialResolver } from '../credential-resolver';
import { LlmConfigService } from '../llm-config.service';
import {
  AnthropicEffort, buildMessageParams, defaultEffort, fromAnthropicMessage, mapAnthropicError, toAnthropicMessages,
} from './anthropic-mapping';

export { defaultEffort };
export type { AnthropicEffort };

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const STATIC_MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', description: 'Most capable model.' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', description: 'Balanced speed and intelligence.' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'anthropic', description: 'Fastest, lowest cost.' },
];

@Injectable()
export class AnthropicProvider implements LlmProvider {
  readonly id = 'anthropic';
  private readonly logger = new Logger(AnthropicProvider.name);
  private clients = new Map<string, Anthropic>();

  /** Overridable in tests. Router owns retries, so the SDK never retries. */
  clientFactory: (apiKey: string) => Anthropic = (apiKey) => new Anthropic({ apiKey, maxRetries: 0 });

  constructor(
    private readonly creds: ProviderCredentialResolver,
    private readonly llmConfig: LlmConfigService,
  ) {}

  isConfigured(): boolean {
    return !!this.creds.resolve('anthropic');
  }

  private client(userId?: string): Anthropic {
    const key = this.creds.resolve('anthropic', userId);
    if (!key) throw new LlmError('auth', 'ANTHROPIC_API_KEY not configured');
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
      for await (const m of this.client().models.list({ limit: 100 })) {
        out.push({ id: m.id, name: m.display_name || m.id, provider: 'anthropic' });
      }
      if (out.length > 0) return out;
    } catch (err: any) {
      this.logger.warn(`models.list failed, using static list: ${err?.message}`);
    }
    return STATIC_MODELS;
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    const cfg = await this.llmConfig.get();
    const effort = cfg.anthropic.effort?.[req.task] ?? defaultEffort(req.task);

    const params = buildMessageParams(req, model, effort, 'anthropic');

    let message: Anthropic.Message;
    try {
      const client = this.client(req.userId);
      if (cfg.anthropic.serverFallback) {
        // Server-side refusal fallback (beta). `fallbacks: 'default'` is typed in SDK 1.8 (BetaFallbacksParam).
        message = (await client.beta.messages.create(
          { ...params, betas: [ANTHROPIC_FALLBACK_BETA], fallbacks: 'default' } as any,
          { signal },
        )) as unknown as Anthropic.Message;
      } else {
        message = await client.messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming, { signal });
      }
    } catch (err) {
      throw this.mapError(err);
    }

    return fromAnthropicMessage(message, model, 'anthropic');
  }

  // ---- mapping (shared with Bedrock) ----------------------------------

  toAnthropicMessages(messages: LlmMessage[]): Anthropic.MessageParam[] {
    return toAnthropicMessages(messages, 'anthropic');
  }

  mapError(err: unknown): LlmError {
    return mapAnthropicError(err);
  }
}
