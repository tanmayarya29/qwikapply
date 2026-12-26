import { AsyncLocalStorage } from 'async_hooks';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { ConnectionId, OwnModels, readOwnModels } from './own-models';

export const BYOK_PROVIDERS = ['gemini', 'anthropic', 'openai'] as const;
export type ByokProvider = (typeof BYOK_PROVIDERS)[number];
/** Free plans, so only for the owner of the computer the app runs on. */
export const OWNER_KEY_PROVIDERS = ['groq', 'openrouter'] as const;

const USER_KEY_TTL_MS = 60_000;

interface CacheEntry {
  at: number;
  keys: Map<string, string>;
  own: OwnModels | null;
}

interface Running {
  userId: string;
  keys: Map<string, string>;
  own: OwnModels | null;
  /** Being tried out, whether switched on or not. */
  trying?: ConnectionId;
}

/**
 * Resolves the API key a provider should use for a request: the user's own (BYOK) key when they
 * stored one, otherwise the platform key from env.
 *
 * Providers call resolve() synchronously, so user keys are loaded ahead of time: LlmService wraps
 * each call in runWithUser(userId, ...), which primes the 60s cache and holds the user's keys for the
 * whole call, however long it takes, so resolve(provider) with no explicit user (e.g. inside embed(), isConfigured()) still sees the
 * caller's key. Decrypted keys live only in memory.
 */
@Injectable()
export class ProviderCredentialResolver {
  private readonly logger = new Logger(ProviderCredentialResolver.name);
  private readonly ambientUser = new AsyncLocalStorage<Running>();
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

  /** Sync. Returns the user's cached key when present, else the platform key. */
  resolve(provider: string, userId?: string): string | undefined {
    const running = this.ambientUser.getStore();
    if (running && (!userId || userId === running.userId)) {
      const own = running.keys.get(provider);
      if (own) return own;
    } else if (userId) {
      const entry = this.cache.get(userId);
      if (entry && Date.now() - entry.at < USER_KEY_TTL_MS) {
        const own = entry.keys.get(provider);
        if (own) return own;
      }
    }
    return this.platformKey(provider);
  }

  /** The ambient user when the call would use their own key, else undefined (the platform's key). Sync, like resolve. */
  ownKeyUser(provider: string): string | undefined {
    const running = this.ambientUser.getStore();
    return running?.keys.get(provider) ? running.userId : undefined;
  }

  /** Primes the cache first, so the user's key is honored even on a cold cache. */
  async resolveForUser(provider: string, userId: string): Promise<string | undefined> {
    await this.prime(userId);
    return this.resolve(provider, userId);
  }

  /** Whether this user has their own key for the provider (primes the cache). */
  async hasUserKey(provider: string, userId: string): Promise<boolean> {
    await this.prime(userId);
    return !!this.cache.get(userId)?.keys.get(provider);
  }

  /** The running user's own choice of models; null for everyone but the owner of this computer. */
  ownModels(): OwnModels | null {
    return this.ambientUser.getStore()?.own ?? null;
  }

  /** Whether the running user switched this connection on, or is trying it out. Never true for anyone but the owner. */
  mayUse(id: ConnectionId): boolean {
    const running = this.ambientUser.getStore();
    return !!running?.own && (running.own.on[id] || running.trying === id);
  }

  /**
   * The Claude plan and the free services are for one person: the owner of the computer this runs on. That is the oldest
   * admin, and only where QWIKAPPLY_LOCAL_AI is set, which scripts/run-local.sh does and a server never should.
   */
  async isOwner(userId: string): Promise<boolean> {
    if (this.config.get<string>('QWIKAPPLY_LOCAL_AI') !== 'true' || !this.prisma) return false;
    const owner = await this.prisma.user.findFirst({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    return owner?.id === userId;
  }

  /** Runs fn with `userId` as the ambient user, after loading their keys. No-op wrapper without a user. */
  async runWithUser<T>(userId: string | undefined, fn: () => Promise<T>, trying?: ConnectionId): Promise<T> {
    if (!userId) return fn();
    await this.prime(userId);
    const { keys, own } = this.cache.get(userId) ?? { keys: new Map<string, string>(), own: null };
    const outer = this.ambientUser.getStore();
    return this.ambientUser.run({ userId, keys, own, trying: trying ?? (outer?.userId === userId ? outer.trying : undefined) }, fn);
  }

  /** Drop a user's cached keys (call after set/delete so this process sees the change immediately). */
  invalidate(userId: string): void {
    this.cache.delete(userId);
  }

  async prime(userId: string): Promise<void> {
    const cached = this.cache.get(userId);
    if (cached && Date.now() - cached.at < USER_KEY_TTL_MS) return;
    const keys = new Map<string, string>();
    if (this.prisma && this.encryption) {
      try {
        const rows = await this.prisma.userProviderKey.findMany({
          where: { userId },
          select: { provider: true, encryptedKey: true },
        });
        for (const row of rows) {
          try {
            keys.set(row.provider, this.encryption.decrypt(row.encryptedKey));
          } catch {
            this.logger.warn(`Could not decrypt a stored ${row.provider} key for user ${userId}; using platform key`);
          }
        }
      } catch (err) {
        // A DB hiccup must not take LLM calls down: fall back to the platform key, don't cache the miss.
        this.logger.warn(`BYOK lookup failed for user ${userId}: ${(err as Error).message}`);
        return;
      }
    }
    this.cache.set(userId, { at: Date.now(), keys, own: await this.loadOwn(userId) });
  }

  /** Fails closed: without a clear answer only the standard models are used. */
  private async loadOwn(userId: string): Promise<OwnModels | null> {
    try {
      if (!(await this.isOwner(userId))) return null;
      return readOwnModels((await this.prisma!.aiModelSettings.findUnique({ where: { userId }, select: { config: true } }))?.config);
    } catch (err) {
      this.logger.warn(`Could not load the chosen AI models: ${(err as Error).message}`);
      return null;
    }
  }

  private platformKey(provider: string): string | undefined {
    switch (provider) {
      case 'gemini':
        return (
          this.config.get<string>('GEMINI_API_KEY') ||
          // Legacy comma-separated list; the router handles failover, so use the first key.
          this.config
            .get<string>('GEMINI_API_KEYS')
            ?.split(',')
            .map((k) => k.trim())
            .find(Boolean) ||
          undefined
        );
      case 'anthropic':
        return this.config.get<string>('ANTHROPIC_API_KEY') || undefined;
      case 'openai':
        return this.config.get<string>('OPENAI_API_KEY') || undefined;
      // 'bedrock' authenticates with the AWS credential chain, not a single API key: BedrockProvider
      // reads AWS_* from ConfigService directly.
      default:
        return undefined;
    }
  }
}
