import type { ProcessRole } from '../process-role';

export const serviceNameFor = (role: ProcessRole): string => (role === 'worker' ? 'qwikapply-worker' : 'qwikapply-api');

let sdk: { shutdown(): Promise<void> } | null = null;

/**
 * Starts OpenTelemetry only when OTEL_EXPORTER_OTLP_ENDPOINT is set; otherwise a complete no-op that does not even load
 * the SDK. Must run before the instrumented modules (http, express, ioredis, pg, ...) are required, so it is invoked from
 * the first import of main.ts / worker.ts (see tracing-init.ts). Idempotent. Returns whether tracing is active.
 */
export function startTracing(role: ProcessRole, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) return false;
  if (sdk) return true;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
  const { PrismaInstrumentation } = require('@prisma/instrumentation');
  /* eslint-enable @typescript-eslint/no-require-imports */

  // Only the layers that matter here; the fs/dns/net instrumentations are noise.
  env.OTEL_NODE_ENABLED_INSTRUMENTATIONS ??= 'http,express,nestjs-core,ioredis,pg,pino';
  env.OTEL_SERVICE_NAME ??= serviceNameFor(role);

  const instance = new NodeSDK({
    serviceName: env.OTEL_SERVICE_NAME,
    traceExporter: new OTLPTraceExporter(), // endpoint/headers come from the standard OTEL_EXPORTER_OTLP_* env vars
    instrumentations: [getNodeAutoInstrumentations(), new PrismaInstrumentation()],
  });
  instance.start();
  sdk = instance;
  const stop = () => void instance.shutdown().catch(() => undefined);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return true;
}
