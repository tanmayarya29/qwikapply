import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * Short-lived key/value store for single-use tokens (Telegram link tokens,
 * OAuth state nonces). Backed by Redis; falls back to an in-memory Map with
 * expiry when Redis is unreachable.
 */
@Injectable()
export class EphemeralStoreService implements OnModuleDestroy {
  private readonly logger = new Logger(EphemeralStoreService.name);
  private readonly redis: Redis;
  private readonly fallback = new Map<string, { value: string; expiresAt: number }>();

  constructor(config: ConfigService) {
    this.redis = new Redis({
      host: config.get('REDIS_HOST', 'localhost'),
      port: Number(config.get('REDIS_PORT', 6379)),
      password: config.get('REDIS_PASSWORD') || undefined,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis unavailable, using in-memory fallback: ${err.message}`));
  }

  async onModuleDestroy() {
    this.redis.disconnect();
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(key, value, 'EX', ttlSeconds);
      return;
    } catch {
      // fall through to memory
    }
    this.sweep();
    this.fallback.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  /** Non-destructive read. Returns null if missing/expired. */
  async get(key: string): Promise<string | null> {
    try {
      const value = await this.redis.get(key);
      if (value !== null) return value;
    } catch {
      // fall through to memory
    }
    const entry = this.fallback.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.fallback.delete(key);
      return null;
    }
    return entry.value;
  }

  async del(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch {
      // fall through to memory
    }
    this.fallback.delete(key);
  }

  /** Atomically reads and deletes a key (single use). Returns null if missing/expired. */
  async consume(key: string): Promise<string | null> {
    try {
      const value = await this.redis.getdel(key);
      if (value !== null) return value;
    } catch {
      // fall through to memory
    }
    const entry = this.fallback.get(key);
    if (!entry) return null;
    this.fallback.delete(key);
    return entry.expiresAt > Date.now() ? entry.value : null;
  }

  /**
   * Best-effort distributed lock: SET key NX EX ttl. Returns true when this caller took the lock.
   * Falls back to an in-process lock when Redis is unreachable (single-instance safety only).
   * The lock is released by TTL expiry, or early with releaseLock().
   */
  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      const res = await this.redis.set(`lock:${key}`, '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      // fall through to memory
    }
    this.sweep();
    const entry = this.fallback.get(`lock:${key}`);
    if (entry && entry.expiresAt > Date.now()) return false;
    this.fallback.set(`lock:${key}`, { value: '1', expiresAt: Date.now() + ttlSeconds * 1000 });
    return true;
  }

  async releaseLock(key: string): Promise<void> {
    await this.del(`lock:${key}`);
  }

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.fallback) {
      if (v.expiresAt <= now) this.fallback.delete(k);
    }
  }
}
