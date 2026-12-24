import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AiKeysService } from './ai-keys.service';

const enc = new EncryptionService({ get: () => '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff' } as any);
const SECRET = 'sk-ant-supersecret-1234';

function setup(opts: { byok?: boolean; check?: 'valid' | 'invalid' | 'unverified' } = {}) {
  const stored = new Map<string, any>();
  const prisma = {
    userProviderKey: {
      findMany: vi.fn(async () => [...stored.values()].map(({ provider, hint, createdAt, updatedAt }) => ({ provider, hint, createdAt, updatedAt }))),
      upsert: vi.fn(async ({ create, select }: any) => {
        stored.set(create.provider, { ...create, createdAt: new Date(), updatedAt: new Date() });
        const r = stored.get(create.provider);
        return Object.fromEntries(Object.keys(select).map((k) => [k, r[k]]));
      }),
      deleteMany: vi.fn(async ({ where }: any) => ({ count: stored.delete(where.provider) ? 1 : 0 })),
    },
  };
  const plans = { limits: vi.fn(async () => ({ byok: opts.byok ?? true })) };
  const audit = { record: vi.fn(async () => {}) };
  const creds = { invalidate: vi.fn() };
  const verifier = { verify: vi.fn(async () => opts.check ?? 'valid') };
  const svc = new AiKeysService(prisma as any, enc, plans as any, audit as any, creds as any, verifier as any);
  return { svc, prisma, stored, audit, creds, verifier };
}

describe('AiKeysService', () => {
  it('rejects free-plan users with a clear 403', async () => {
    const { svc, prisma } = setup({ byok: false });
    await expect(svc.set('u1', 'anthropic', SECRET)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.set('u1', 'anthropic', SECRET)).rejects.toThrow(/Pro and Team/);
    expect(prisma.userProviderKey.upsert).not.toHaveBeenCalled();
  });

  it('rejects unknown providers', async () => {
    const { svc } = setup();
    await expect(svc.set('u1', 'bedrock', SECRET)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stores the key encrypted, returns only metadata, audits without the key, and invalidates the cache', async () => {
    const { svc, stored, audit, creds } = setup();
    const res = await svc.set('u1', 'anthropic', `  ${SECRET}\n`, '1.2.3.4');
    expect(JSON.stringify(res)).not.toContain(SECRET);
    expect(res.hint).toBe('1234');
    const row = stored.get('anthropic');
    expect(row.encryptedKey).not.toContain(SECRET);
    expect(enc.decrypt(row.encryptedKey)).toBe(SECRET);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai_key.set', target: 'anthropic', ip: '1.2.3.4' }));
    expect(creds.invalidate).toHaveBeenCalledWith('u1');
  });

  it('refuses a key the provider rejects, but accepts an unverifiable one', async () => {
    await expect(setup({ check: 'invalid' }).svc.set('u1', 'openai', SECRET)).rejects.toThrow(/rejected/);
    await expect(setup({ check: 'unverified' }).svc.set('u1', 'openai', SECRET)).resolves.toBeTruthy();
  });

  it('list() never selects the encrypted key', async () => {
    const { svc, prisma } = setup();
    await svc.set('u1', 'gemini', SECRET);
    const out = await svc.list('u1');
    expect(JSON.stringify(out)).not.toMatch(/encrypted|supersecret/);
    const select = (prisma.userProviderKey.findMany.mock.calls[0] as any)[0].select;
    expect(select.encryptedKey).toBeUndefined();
  });

  it('delete works even on a free plan and is audited', async () => {
    const { svc, audit } = setup({ byok: false });
    // seed directly through a pro instance sharing nothing: delete of a missing key is a no-op
    expect(await svc.remove('u1', 'gemini')).toEqual({ deleted: false });
    expect(audit.record).not.toHaveBeenCalled();
    const pro = setup();
    await pro.svc.set('u1', 'gemini', SECRET);
    expect(await pro.svc.remove('u1', 'gemini')).toEqual({ deleted: true });
    expect(pro.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai_key.delete' }));
  });
});
