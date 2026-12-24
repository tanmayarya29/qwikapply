import * as Sentry from '@sentry/nestjs';

const SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-api-key'];

/** Removes credential-bearing headers from an event's request (mutates and returns the event). */
export function scrubEvent<T extends { request?: { headers?: Record<string, unknown>; cookies?: unknown } }>(event: T): T {
  const req = event.request;
  if (req) {
    if (req.headers) {
      for (const key of Object.keys(req.headers)) {
        if (SENSITIVE_HEADERS.includes(key.toLowerCase())) delete req.headers[key];
      }
    }
    delete req.cookies;
  }
  return event;
}

let initialised = false;

/**
 * Initialises Sentry only when SENTRY_DSN is set; otherwise a complete no-op. Safe to call more than once
 * (main.ts delegates to worker.ts for the worker role). Returns whether Sentry is active.
 */
export function initSentry(env: NodeJS.ProcessEnv = process.env): boolean {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return false;
  if (initialised) return true;
  Sentry.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development',
    release: env.SENTRY_RELEASE || undefined,
    // @sentry/nestjs v11 replaced `sendDefaultPii` with `dataCollection`: this is the equivalent of
    // sendDefaultPii=false (no user info, cookies, headers, bodies or query strings are attached).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    tracesSampleRate: Number(env.SENTRY_TRACES_SAMPLE_RATE ?? 0) || 0,
    beforeSend: (event) => scrubEvent(event),
  });
  initialised = true;
  return true;
}
