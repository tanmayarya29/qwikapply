import { describe, expect, it } from 'vitest';
import { resolveRole, runsBackground, servesHttp } from './process-role';
import { validate } from '../config/env.validation';

describe('process role', () => {
  it('defaults to all and is case/space tolerant', () => {
    expect(resolveRole(undefined)).toBe('all');
    expect(resolveRole('')).toBe('all');
    expect(resolveRole(' Worker ')).toBe('worker');
  });

  it('rejects unknown roles', () => {
    expect(() => resolveRole('web')).toThrow(/Invalid ROLE/);
  });

  it('maps roles to capabilities', () => {
    expect([servesHttp('api'), runsBackground('api')]).toEqual([true, false]);
    expect([servesHttp('worker'), runsBackground('worker')]).toEqual([false, true]);
    expect([servesHttp('all'), runsBackground('all')]).toEqual([true, true]);
  });

  it('env validation rejects a bad ROLE', () => {
    const base = { JWT_SECRET: 'x'.repeat(32), ENCRYPTION_KEY: '00'.repeat(32) };
    expect(() => validate({ ...base, ROLE: 'nope' })).toThrow(/ROLE/);
    expect(() => validate({ ...base, ROLE: 'api' })).not.toThrow();
    expect(() => validate({ ...base })).not.toThrow();
  });
});
