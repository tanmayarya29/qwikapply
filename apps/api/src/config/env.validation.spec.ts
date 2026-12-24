import { describe, it, expect } from 'vitest';
import { validate, parseEncryptionKey } from './env.validation';

const JWT = 'j'.repeat(32);
const KEY = 'ab'.repeat(32);

describe('env validation', () => {
  it('passes with valid values and returns the config', () => {
    const cfg = { JWT_SECRET: JWT, ENCRYPTION_KEY: KEY, OTHER: 'x' };
    expect(validate(cfg)).toBe(cfg);
  });

  it('accepts a base64 32-byte key', () => {
    const b64 = Buffer.alloc(32, 7).toString('base64');
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: b64 })).not.toThrow();
  });

  it('throws when JWT_SECRET is missing', () => {
    expect(() => validate({ ENCRYPTION_KEY: KEY })).toThrow(/JWT_SECRET/);
  });

  it('throws when JWT_SECRET is too short', () => {
    expect(() => validate({ JWT_SECRET: 'short', ENCRYPTION_KEY: KEY })).toThrow(/JWT_SECRET/);
  });

  it('throws when ENCRYPTION_KEY is missing', () => {
    expect(() => validate({ JWT_SECRET: JWT })).toThrow(/ENCRYPTION_KEY/);
  });

  it('throws when ENCRYPTION_KEY is too short', () => {
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: 'abcd' })).toThrow(/ENCRYPTION_KEY/);
  });

  it('reports both problems at once', () => {
    expect(() => validate({})).toThrow(/JWT_SECRET[\s\S]*ENCRYPTION_KEY/);
  });

  it('parseEncryptionKey returns a 32-byte buffer for hex', () => {
    expect(parseEncryptionKey(KEY)?.length).toBe(32);
    expect(parseEncryptionKey(undefined)).toBeNull();
  });
});

describe('env validation: SENTRY_DSN', () => {
  it('is optional', () => {
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: KEY })).not.toThrow();
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: KEY, SENTRY_DSN: '' })).not.toThrow();
  });
  it('must be an http(s) URL when set', () => {
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: KEY, SENTRY_DSN: 'https://k@o.example/1' })).not.toThrow();
    expect(() => validate({ JWT_SECRET: JWT, ENCRYPTION_KEY: KEY, SENTRY_DSN: 'nope' })).toThrow(/SENTRY_DSN/);
  });
});

describe('env validation: VAPID', () => {
  const base = { JWT_SECRET: JWT, ENCRYPTION_KEY: KEY };
  it('allows none, or both keys', () => {
    expect(() => validate(base)).not.toThrow();
    expect(() => validate({ ...base, VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b', VAPID_SUBJECT: 'mailto:a@b.test' })).not.toThrow();
  });
  it('rejects a lone key or a bad subject', () => {
    expect(() => validate({ ...base, VAPID_PUBLIC_KEY: 'a' })).toThrow(/VAPID/);
    expect(() => validate({ ...base, VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b', VAPID_SUBJECT: 'nope' })).toThrow(/VAPID_SUBJECT/);
  });
});
