import Redis from 'ioredis';
import type { ProcessRole } from '../../common/process-role';

/**
 * How this process delivers realtime events.
 *   server  has a socket.io Server (api / all). Emits go through it; the Redis adapter fans them out to
 *           every api instance, including ones other than this process.
 *   emitter no socket.io Server (worker). Emits are published to Redis via @socket.io/redis-emitter and the
 *           api processes' adapters deliver them to the browsers.
 */
export type RealtimeMode = 'server' | 'emitter';

export function realtimeMode(role: ProcessRole): RealtimeMode {
  return role === 'worker' ? 'emitter' : 'server';
}

export interface RedisSettings {
  host: string;
  port: number;
  password?: string;
}

export function redisSettings(get: (key: string, fallback?: unknown) => unknown): RedisSettings {
  return {
    host: String(get('REDIS_HOST', 'localhost')),
    port: Number(get('REDIS_PORT', 6379)),
    password: (get('REDIS_PASSWORD') as string | undefined) || undefined,
  };
}

/** A dedicated ioredis connection for socket.io pub/sub (subscriber connections cannot issue other commands). */
export function createRealtimeRedis(settings: RedisSettings, onError?: (err: Error) => void): Redis {
  const client = new Redis({ ...settings, retryStrategy: (times) => Math.min(times * 500, 5000) });
  client.on('error', (err) => onError?.(err));
  return client;
}
