import { Writable } from 'stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { buildLoggerParams, genRequestId, REDACT_PATHS } from './logging.config';
import { logContextMixin, withLogContext } from './log-context';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });
  const logger = pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, stream);
  return { logger, lines };
}

describe('logging', () => {
  it('redacts auth headers, cookies, passwords, tokens and keys', () => {
    const { logger, lines } = capture();
    logger.info({
      req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1', 'x-api-key': 'k1', 'stripe-signature': 's' } },
      res: { headers: { 'set-cookie': 'sid=2' } },
      body: { password: 'hunter2', token: 't', apiKey: 'sk-1', key: 'sk-2', accessToken: 'a', refreshToken: 'r' },
      password: 'top', token: 'top',
    });
    const out = lines.join('');
    for (const secret of ['Bearer abc', 'sid=1', 'k1', 'sid=2', 'hunter2', 'sk-1', 'sk-2', '"a"', '"r"']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('echoes a sane inbound x-request-id and mints one otherwise', () => {
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => { headers[k] = v; } } as any;
    expect(genRequestId({ headers: { 'x-request-id': 'abc-12345678' } } as any, res)).toBe('abc-12345678');
    expect(headers['x-request-id']).toBe('abc-12345678');
    const minted = genRequestId({ headers: { 'x-request-id': 'bad id\nx' } } as any, res);
    expect(minted).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers['x-request-id']).toBe(minted);
  });
});

describe('request and run context', () => {
  it('customProps puts requestId (and userId when authenticated) on every request line', () => {
    const params: any = buildLoggerParams({ NODE_ENV: 'production' } as any);
    expect(params.pinoHttp.customProps({ id: 'req-1' })).toEqual({ requestId: 'req-1' });
    expect(params.pinoHttp.customProps({ id: 'req-2', user: { sub: 'u1' } })).toEqual({ requestId: 'req-2', userId: 'u1' });
  });

  it('withLogContext adds applicationId to log lines inside the run only', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });
    const logger = pino({ mixin: logContextMixin }, stream);
    await withLogContext({ applicationId: 'app-1' }, async () => {
      await Promise.resolve();
      logger.info('inside');
    });
    logger.info('outside');
    expect(JSON.parse(lines[0])).toMatchObject({ applicationId: 'app-1', msg: 'inside' });
    expect(JSON.parse(lines[1]).applicationId).toBeUndefined();
  });
});
