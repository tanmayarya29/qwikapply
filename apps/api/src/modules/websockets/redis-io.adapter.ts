import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import type { ServerOptions } from 'socket.io';
import { createRealtimeRedis, RedisSettings } from './realtime';

/**
 * socket.io adapter backed by Redis pub/sub so that broadcasts from other processes (the worker, via
 * @socket.io/redis-emitter) and other api instances reach the sockets connected to this one.
 */
export class RedisIoAdapter extends IoAdapter {
  protected readonly logger = new Logger(RedisIoAdapter.name);
  private readonly pub: Redis;
  private readonly sub: Redis;

  constructor(app: INestApplicationContext, settings: RedisSettings) {
    super(app);
    const onError = (err: Error) => this.logger.warn(`Realtime Redis error: ${err.message}`);
    this.pub = createRealtimeRedis(settings, onError);
    this.sub = this.pub.duplicate();
    this.sub.on('error', onError);
  }

  createIOServer(port: number | undefined, options?: ServerOptions) {
    const server = super.createIOServer(port, options);
    server.adapter(createAdapter(this.pub, this.sub));
    return server;
  }

  async dispose() {
    this.pub.disconnect();
    this.sub.disconnect();
  }
}
