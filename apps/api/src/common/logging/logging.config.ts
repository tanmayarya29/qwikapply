import { randomUUID } from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import type { Params } from 'nestjs-pino';
import { logContextMixin } from './log-context';

/** Paths scrubbed from every log line (pino fast-redact syntax). */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-goog-api-key"]',
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  '*.apiKey',
  '*.key',
  '*.secret',
  '*.encryptedKey',
  '*.imapPassword',
  '*.credentialsEncrypted',
  '*.cookiesEncrypted',
  'password',
  'token',
  'apiKey',
  'authorization',
  'cookie',
];

const SAFE_REQUEST_ID = /^[A-Za-z0-9._\-:]{8,128}$/;

/** Honors an inbound x-request-id when it looks sane, otherwise mints one. Always echoed on the response. */
export function genRequestId(req: IncomingMessage, res: ServerResponse): string {
  const inbound = req.headers['x-request-id'];
  const candidate = Array.isArray(inbound) ? inbound[0] : inbound;
  const id = candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
  res.setHeader('x-request-id', id);
  return id;
}

function prettyTransport(): any {
  try {
    require.resolve('pino-pretty');
    return { target: 'pino-pretty', options: { singleLine: true, colorize: true, translateTime: 'SYS:HH:MM:ss' } };
  } catch {
    return undefined; // pino-pretty not installed: plain JSON
  }
}

export function buildLoggerParams(env: NodeJS.ProcessEnv = process.env): Params {
  const production = env.NODE_ENV === 'production';
  return {
    pinoHttp: {
      level: env.LOG_LEVEL || (production ? 'info' : 'debug'),
      genReqId: genRequestId,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      autoLogging: {
        ignore: (req: IncomingMessage) => !!req.url && /\/health(\?|$)/.test(req.url),
      },
      mixin: logContextMixin,
      // requestId is on every line logged during the request (the child logger inherits these props).
      customProps: (req: IncomingMessage) => {
        const r = req as IncomingMessage & { id?: string | number; user?: { sub?: string } };
        return { requestId: r.id, ...(r.user?.sub ? { userId: r.user.sub } : {}) };
      },
      // Never log bodies; only a trimmed, redacted view of the request.
      serializers: {
        req: (req: { id?: string; method?: string; url?: string; headers?: Record<string, unknown> }) => ({
          id: req.id,
          method: req.method,
          url: req.url?.split('?')[0],
          headers: req.headers,
        }),
      },
      transport: production ? undefined : prettyTransport(),
    },
  };
}
