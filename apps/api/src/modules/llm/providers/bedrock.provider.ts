import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import type Anthropic from '@anthropic-ai/sdk';
import { LlmError, LlmProvider, LlmRequest, LlmResponse, ModelInfo } from '../llm.types';
import { LlmConfigService } from '../llm-config.service';
import { buildMessageParams, defaultEffort, fromAnthropicMessage, mapAnthropicError } from './anthropic-mapping';

/**
 * Claude via AWS Bedrock, using the SDK's `AnthropicBedrockMantle` client
 * (https://bedrock-mantle.{region}.api.aws/anthropic, SigV4). It exposes the same Messages API
 * as the direct Anthropic client, so request/response/error mapping is shared (anthropic-mapping.ts).
 *
 * Model ids: the SDK types and README do not enumerate Mantle model ids (the README's only example
 * is for the InvokeModel client: 'global.anthropic.claude-sonnet-5-5'). Mantle ids are the unprefixed-by-region
 * Bedrock form 'anthropic.<model>', which is what the static list below uses. Any id (including a
 * 'global.'/'us.' inference-profile id) can be routed since it is passed through verbatim.
 * UNVERIFIED against a live account.
 *
 * Auth precedence (SDK): AWS_BEARER_TOKEN_BEDROCK > explicit keys > AWS_PROFILE > AWS_ACCESS_KEY_ID/SECRET > default chain.
 */
export const BEDROCK_DEFAULT_MODEL = 'anthropic.claude-opus-5-5';

const STATIC_MODELS: ModelInfo[] = [
  { id: 'anthropic.claude-opus-5-5', name: 'Claude Opus 5.5 (Bedrock)', provider: 'bedrock', description: 'Most capable model.' },
  { id: 'anthropic.claude-sonnet-5-5', name: 'Claude Sonnet 5.5 (Bedrock)', provider: 'bedrock', description: 'Balanced speed and intelligence.' },
  { id: 'anthropic.claude-haiku-5-5', name: 'Claude Haiku 5.5 (Bedrock)', provider: 'bedrock', description: 'Fastest, lowest cost.' },
];

export interface BedrockClientConfig {
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  profile?: string;
}

@Injectable()
export class BedrockProvider implements LlmProvider {
  readonly id = 'bedrock';
  private clients = new Map<string, Anthropic>();

  /** Overridable in tests. Router owns retries, so the SDK never retries. */
  clientFactory: (cfg: BedrockClientConfig) => Anthropic = (cfg) =>
    new AnthropicBedrockMantle({
      awsRegion: cfg.region,
      awsAccessKey: cfg.accessKeyId,
      awsSecretAccessKey: cfg.secretAccessKey,
      awsSessionToken: cfg.sessionToken,
      awsProfile: cfg.profile,
      maxRetries: 0,
    }) as unknown as Anthropic;

  constructor(
    private readonly config: ConfigService,
    private readonly llmConfig: LlmConfigService,
  ) {}

  // TODO(BYOK): per-user AWS credentials; credential-resolver deals only in single API keys today.
  private resolve(): BedrockClientConfig | undefined {
    const region = this.config.get<string>('BEDROCK_REGION') || this.config.get<string>('AWS_REGION');
    if (!region) return undefined;
    const accessKeyId = this.config.get<string>('AWS_ACCESS_KEY_ID') || undefined;
    const secretAccessKey = this.config.get<string>('AWS_SECRET_ACCESS_KEY') || undefined;
    const profile = this.config.get<string>('AWS_PROFILE') || undefined;
    const keys = accessKeyId && secretAccessKey;
    if (!keys && !profile) return undefined;
    return {
      region,
      ...(keys ? { accessKeyId, secretAccessKey, sessionToken: this.config.get<string>('AWS_SESSION_TOKEN') || undefined } : {}),
      ...(profile ? { profile } : {}),
    };
  }

  isConfigured(): boolean {
    return !!this.resolve();
  }

  private client(): Anthropic {
    const cfg = this.resolve();
    if (!cfg) throw new LlmError('auth', 'AWS credentials/region not configured for Bedrock');
    const key = JSON.stringify(cfg);
    let c = this.clients.get(key);
    if (!c) {
      c = this.clientFactory(cfg);
      this.clients.set(key, c);
    }
    return c;
  }

  /** Mantle has no models endpoint; static list only (no network). */
  async listModels(): Promise<ModelInfo[]> {
    return this.isConfigured() ? STATIC_MODELS : [];
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    const cfg = await this.llmConfig.get();
    const effort = cfg.anthropic.effort?.[req.task] ?? defaultEffort(req.task);
    // No `fallbacks` beta: server-side refusal fallback is an Anthropic-API-only feature.
    const params = buildMessageParams(req, model, effort, 'bedrock');

    let message: Anthropic.Message;
    try {
      message = await this.client().messages.create(
        params as unknown as Anthropic.MessageCreateParamsNonStreaming,
        { signal },
      );
    } catch (err) {
      throw mapAnthropicError(err);
    }
    return fromAnthropicMessage(message, model, 'bedrock');
  }
}
