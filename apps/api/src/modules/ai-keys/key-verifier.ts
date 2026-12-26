import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type KeyCheck = 'valid' | 'invalid' | 'unverified';

/**
 * Cheap liveness check of a user-supplied key: lists models (no tokens spent).
 * Only an explicit 401/403 counts as invalid; network errors, rate limits and 5xx are
 * 'unverified' so a provider outage never blocks saving a good key.
 */
@Injectable()
export class KeyVerifier {
  private readonly logger = new Logger(KeyVerifier.name);

  constructor(private readonly config: ConfigService) {}

  async verify(provider: string, key: string): Promise<KeyCheck> {
    if (this.config.get<string>('AI_KEYS_VERIFY') === 'false') return 'unverified';
    const req = this.request(provider, key);
    if (!req) return 'unverified';
    try {
      const res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(8000) });
      if (res.ok) return 'valid';
      if (res.status === 401 || res.status === 403 || (provider === 'gemini' && res.status === 400)) return 'invalid';
      return 'unverified';
    } catch (err) {
      this.logger.debug(`Key verification for ${provider} inconclusive: ${(err as Error).message}`);
      return 'unverified';
    }
  }

  private request(provider: string, key: string): { url: string; headers: Record<string, string> } | null {
    switch (provider) {
      case 'gemini':
        return {
          url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
          headers: { 'x-goog-api-key': key },
        };
      case 'anthropic':
        return {
          url: 'https://api.anthropic.com/v1/models?limit=1',
          headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        };
      case 'openai':
        return { url: 'https://api.openai.com/v1/models', headers: { authorization: `Bearer ${key}` } };
      case 'groq':
        return { url: 'https://api.groq.com/openai/v1/models', headers: { authorization: `Bearer ${key}` } };
      case 'openrouter': // its list of models is public, so that would accept any key
        return { url: 'https://openrouter.ai/api/v1/key', headers: { authorization: `Bearer ${key}` } };
      default:
        return null;
    }
  }
}
