import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Emitter } from '@socket.io/redis-emitter';
import type Redis from 'ioredis';
import { resolveRole, ProcessRole } from '../../common/process-role';
import { signedInBefore } from '../auth/strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { createRealtimeRedis, realtimeMode, redisSettings } from './realtime';

/**
 * WEB_URL may be a comma-separated list of allowed origins. Gateway decorators cannot use DI,
 * so it is read from process.env lazily, per handshake (ConfigModule has loaded .env by then).
 */
function allowedOrigins(): string[] {
  return (process.env.WEB_URL || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

@WebSocketGateway({
  cors: {
    origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => {
      // Non-browser clients send no Origin header
      cb(null, !origin || allowedOrigins().includes(origin));
    },
    credentials: true,
  },
})
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(EventsGateway.name);

  private emitter?: Emitter;
  private emitterRedis?: Redis;

  /** Process role (ROLE env). A plain field, not a constructor param, so Nest DI ignores it; tests override it. */
  role: ProcessRole = resolveRole();

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleDestroy() {
    this.emitterRedis?.disconnect();
  }

  /**
   * Authenticates the handshake with a JWT (handshake.auth.token or Authorization header)
   * and joins the user's private room. Unauthenticated sockets are disconnected.
   */
  async handleConnection(client: Socket) {
    try {
      const authToken = client.handshake.auth?.token;
      const header = client.handshake.headers?.authorization;
      const token =
        (typeof authToken === 'string' && authToken.replace(/^Bearer\s+/i, '')) ||
        (typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined);
      if (!token) throw new Error('missing token');

      const payload = await this.jwt.verifyAsync<{ sub: string; iat?: number }>(token);
      if (!payload?.sub) throw new Error('invalid payload');

      // A still-valid JWT must not open a socket for a suspended (or deleted) account.
      const account = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { suspendedAt: true, passwordChangedAt: true } });
      if (!account || signedInBefore(payload.iat, account.passwordChangedAt)) throw new Error('unknown user or old session');
      if (account.suspendedAt) {
        this.logger.warn(`Rejecting socket ${client.id}: user ${payload.sub.substring(0, 8)} is suspended`);
        client.emit('error', { code: 'suspended' });
        client.disconnect(true);
        return;
      }

      client.data.userId = payload.sub;
      await client.join(`user:${payload.sub}`);
      this.logger.log(`Client connected: ${client.id} (user ${payload.sub.substring(0, 8)})`);
    } catch {
      this.logger.warn(`Rejecting unauthenticated socket ${client.id}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('ping')
  handlePing(@MessageBody() data: any): string {
    return 'pong';
  }

  /**
   * Send to a specific user's room (joined server-side after JWT verification).
   */
  sendToUser(userId: string, event: string, payload: any) {
    const room = `user:${userId}`;
    if (realtimeMode(this.role) === 'emitter') {
      // Worker process: no socket.io server here. Publish via Redis; the api processes deliver it.
      this.getEmitter().to(room).emit(event, payload);
      return;
    }
    this.server.to(room).emit(event, payload);
  }

  /** Closes every open socket of a user, on every api instance (Redis adapter) and from the worker (emitter). */
  disconnectUser(userId: string) {
    const room = `user:${userId}`;
    if (realtimeMode(this.role) === 'emitter') {
      this.getEmitter().in(room).disconnectSockets(true);
      return;
    }
    this.server.in(room).disconnectSockets(true);
  }

  private getEmitter(): Emitter {
    if (!this.emitter) {
      this.emitterRedis = createRealtimeRedis(
        redisSettings((k, d) => this.config.get(k, d)),
        (err) => this.logger.warn(`Realtime Redis error: ${err.message}`),
      );
      this.emitter = new Emitter(this.emitterRedis);
    }
    return this.emitter;
  }
}
