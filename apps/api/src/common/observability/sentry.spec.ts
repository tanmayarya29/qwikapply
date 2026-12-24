import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nestjs', () => ({ init: vi.fn() }));

describe('initSentry', () => {
  beforeEach(() => vi.resetModules());

  it('is a no-op without SENTRY_DSN', async () => {
    const Sentry = await import('@sentry/nestjs');
    const { initSentry } = await import('./sentry');
    expect(initSentry({} as any)).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('initialises with environment, release and no default PII when the DSN is set', async () => {
    const Sentry = await import('@sentry/nestjs');
    const { initSentry } = await import('./sentry');
    expect(initSentry({ SENTRY_DSN: 'https://k@o.example/1', NODE_ENV: 'production', SENTRY_RELEASE: 'v1' } as any)).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'production', release: 'v1', dataCollection: expect.objectContaining({ userInfo: false, cookies: false, httpHeaders: false }) }),
    );
  });
});

describe('scrubEvent', () => {
  it('drops authorization and cookie headers', async () => {
    const { scrubEvent } = await import('./sentry');
    const ev = scrubEvent({ request: { headers: { Authorization: 'x', Cookie: 'y', accept: 'z' }, cookies: { a: 1 } } });
    expect(ev.request?.headers).toEqual({ accept: 'z' });
    expect(ev.request?.cookies).toBeUndefined();
  });
});
