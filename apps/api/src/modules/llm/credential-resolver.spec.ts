import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { ProviderCredentialResolver } from './credential-resolver';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const enc = new EncryptionService({ get: () => KEY } as any);

function setup(rows: { provider: string; encryptedKey: string }[] = [], env: Record<string, string> = { ANTHROPIC_API_KEY: 'platform-anthropic' }) {
  const prisma = { userProviderKey: { findMany: vi.fn(async () => rows) } };
  const config = { get: (k: string) => env[k] };
  const resolver = new ProviderCredentialResolver(config as any, prisma as any, enc);
  return { resolver, prisma };
}

describe('ProviderCredentialResolver (BYOK)', () => {
  let rows: { provider: string; encryptedKey: string }[];
  beforeEach(() => {
    rows = [{ provider: 'anthropic', encryptedKey: enc.encrypt('user-anthropic') }];
  });

  it('prefers the user key over the platform key', async () => {
    const { resolver } = setup(rows);
    expect(await resolver.resolveForUser('anthropic', 'u1')).toBe('user-anthropic');
  });

  it('falls back to the platform key when the user has none for that provider', async () => {
    const { resolver } = setup(rows, { OPENAI_API_KEY: 'platform-openai' });
    expect(await resolver.resolveForUser('openai', 'u1')).toBe('platform-openai');
  });

  it('uses the platform key with no user', () => {
    const { resolver } = setup(rows);
    expect(resolver.resolve('anthropic')).toBe('platform-anthropic');
  });

  it('caches for 60s then reloads', async () => {
    vi.useFakeTimers();
    try {
      const { resolver, prisma } = setup(rows);
      await resolver.resolveForUser('anthropic', 'u1');
      await resolver.resolveForUser('anthropic', 'u1');
      expect(prisma.userProviderKey.findMany).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(61_000);
      await resolver.resolveForUser('anthropic', 'u1');
      expect(prisma.userProviderKey.findMany).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidate() makes a change visible immediately', async () => {
    const { resolver, prisma } = setup(rows);
    await resolver.prime('u1');
    prisma.userProviderKey.findMany.mockResolvedValueOnce([]);
    resolver.invalidate('u1');
    expect(await resolver.resolveForUser('anthropic', 'u1')).toBe('platform-anthropic');
  });

  it('keeps the user key for a whole call, longer than the cache holds it', async () => {
    const { resolver } = setup(rows);
    vi.useFakeTimers();
    try {
      await resolver.runWithUser('u1', async () => {
        vi.advanceTimersByTime(10 * 60_000);
        resolver.invalidate('u1');
        expect(resolver.resolve('anthropic')).toBe('user-anthropic');
        expect(resolver.resolve('anthropic', 'u1')).toBe('user-anthropic');
        expect(resolver.ownKeyUser('anthropic')).toBe('u1');
        expect(resolver.resolve('anthropic', 'u2')).toBe('platform-anthropic');
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('runWithUser exposes the key to userId-less resolve() calls (embed path, isConfigured)', async () => {
    const { resolver } = setup(rows);
    expect(resolver.resolve('anthropic')).toBe('platform-anthropic');
    await resolver.runWithUser('u1', async () => {
      expect(resolver.resolve('anthropic')).toBe('user-anthropic');
    });
    expect(resolver.resolve('anthropic')).toBe('platform-anthropic');
  });

  it('survives a corrupt stored key and a DB failure by using the platform key', async () => {
    const { resolver } = setup([{ provider: 'anthropic', encryptedKey: 'garbage' }]);
    expect(await resolver.resolveForUser('anthropic', 'u1')).toBe('platform-anthropic');
    const failing = setup();
    failing.prisma.userProviderKey.findMany.mockRejectedValue(new Error('db down'));
    expect(await failing.resolver.resolveForUser('anthropic', 'u2')).toBe('platform-anthropic');
  });
});
