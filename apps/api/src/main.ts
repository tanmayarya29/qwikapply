import './common/observability/tracing-init'; // must be first: OpenTelemetry patches http/express/ioredis on require
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule, disableBackgroundProcessors } from './app.module';
import { resolveRole } from './common/process-role';
import { initSentry } from './common/observability/sentry';
import { setupDocs } from './common/openapi';
import { RedisIoAdapter } from './modules/websockets/redis-io.adapter';
import { redisSettings } from './modules/websockets/realtime';

async function bootstrap() {
  initSentry();
  const role = resolveRole();
  if (role === 'worker') {
    // The worker has no HTTP surface; it has its own entrypoint.
    const { bootstrapWorker } = await import('./worker');
    return bootstrapWorker();
  }
  process.env.ROLE = role; // health reports it

  disableBackgroundProcessors(role);
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(role), {
    bufferLogs: true,
    rawBody: true, // Stripe webhook signature needs the exact bytes
  });
  app.useLogger(app.get(Logger));
  const config = app.get(ConfigService);

  // Realtime: Redis-backed adapter so worker emits (and other api instances) reach these sockets.
  app.useWebSocketAdapter(new RedisIoAdapter(app, redisSettings((k, d) => config.get(k, d))));

  // Behind a load balancer the client IP (audit log) comes from X-Forwarded-For.
  if (config.get('TRUST_PROXY')) {
    app.set('trust proxy', config.get('TRUST_PROXY') === 'true' ? 1 : config.get('TRUST_PROXY'));
  }

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // CORS
  // WEB_URL may be a comma-separated list of allowed origins
  const allowedOrigins = String(config.get('WEB_URL', 'http://localhost:3000'))
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });

  // Global prefix
  app.setGlobalPrefix('api/v1');

  // OpenAPI spec + UI (non-production, or admin Bearer token in production)
  setupDocs(app);

  // Enable shutdown hooks
  app.enableShutdownHooks();

  const port = config.get('API_PORT', 4000);
  // Unset listens on every network interface, as a server needs; a personal computer sets 127.0.0.1.
  const host = config.get<string>('API_HOST');
  await (host ? app.listen(port, host) : app.listen(port));
  const log = app.get(Logger);
  log.log(`QwikApply ${role} running on http://localhost:${port}`, 'Bootstrap');
  log.log(`Bull Board (admin Bearer token required): http://localhost:${port}/api/v1/admin/queues`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error('Fatal error during bootstrap', err);
  process.exit(1);
});
