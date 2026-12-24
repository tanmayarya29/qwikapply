import './common/observability/tracing-init'; // must be first (see main.ts)
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { initSentry } from './common/observability/sentry';

/**
 * Worker process: a Nest application context (no HTTP listener) that runs the BullMQ apply
 * processor and every @Cron job. Browser automation lives here, never in the api process.
 */
export async function bootstrapWorker() {
  initSentry();
  process.env.ROLE = 'worker';
  const app = await NestFactory.createApplicationContext(AppModule.register('worker'), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app.get(Logger).log('QwikApply worker started (apply processor + scheduled jobs; no HTTP)', 'Bootstrap');
  return app;
}

if (require.main === module) {
  bootstrapWorker().catch((err) => {
    console.error('Fatal error during worker bootstrap', err);
    process.exit(1);
  });
}
