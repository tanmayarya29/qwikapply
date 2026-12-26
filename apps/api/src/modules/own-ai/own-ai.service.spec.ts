import { describe, expect, it, vi } from 'vitest';
import { LlmError } from '../llm/llm.types';
import { OwnAiService } from './own-ai.service';

function setup(o: { owner?: boolean; config?: unknown } = {}) {
  let config = o.config;
  const kv = new Map<string, string>();
  const locks = new Set<string>();
  const prisma = {
    aiModelSettings: { findUnique: async () => (config ? { config } : null), upsert: vi.fn(async ({ update }: any) => { config = update.config; }) },
    userProviderKey: { findUnique: async ({ where }: any) => (where.userId_provider.provider === 'groq' ? { hint: 'abcd' } : null) },
  };
  const creds = { isOwner: async () => o.owner ?? true, invalidate: vi.fn(), runWithUser: vi.fn(async (_u: string, fn: () => any, _trying?: string) => fn()) };
  const providers = ['gemini', 'ollama', 'claude_code', 'groq', 'openrouter'].map((id) => ({ id, isConfigured: () => true, listModels: vi.fn(async () => [{ id: 'm1', name: 'M1', provider: id }]) }));
  const llm = { planUsedToday: async () => 2, cooldownRemainingMs: async () => 0, generateText: vi.fn(async () => 'pong') };
  const matching = { compareScores: vi.fn(async (): Promise<any> => ({ jobs: 12, scored: 12 })) };
  const store = {
    get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: string) => void kv.set(k, v),
    acquireLock: async (k: string) => !locks.has(k) && !!locks.add(k), releaseLock: async (k: string) => void locks.delete(k),
  };
  const audit = { record: vi.fn(async () => {}) };
  const svc = new OwnAiService(providers as any, prisma as any, creds as any, { getRoute: async () => [{ provider: 'gemini', model: 'g' }] } as any, llm as any, matching as any, store as any, audit as any);
  svc.findClaude = () => null;
  return { svc, prisma, creds, providers, llm, matching, audit };
}

describe('choosing AI models', () => {
  it('is for the owner of the computer only', async () => {
    const { svc, prisma, providers } = setup({ owner: false });
    expect(await svc.get('u')).toMatchObject({ available: false, connections: [], work: [] });
    await expect(svc.save('u', { on: { ollama: true } })).rejects.toThrow(/owner/);
    await expect(svc.test('u', 'claude_code', 'haiku')).rejects.toThrow(/owner/);
    await expect(svc.compare('u', 'ollama', 'm1')).rejects.toThrow(/owner/);
    expect(prisma.aiModelSettings.upsert).not.toHaveBeenCalled();
    for (const p of providers) expect(p.listModels).not.toHaveBeenCalled();
  });
  it('starts with Gemini only, and says what each connection still needs', async () => {
    const { svc, providers } = setup();
    providers[1].listModels.mockRejectedValue(new Error('refused'));
    const byId = Object.fromEntries((await svc.get('u')).connections.map((c) => [c.id, c]));
    expect(Object.values(byId).filter((c) => c.on).map((c) => c.id)).toEqual(['gemini']);
    expect(byId.ollama.problem).toMatch(/not running/);
    expect(byId.claude_code.problem).toMatch(/not installed/);
    expect(byId.groq).toMatchObject({ ready: true, keyHint: 'abcd' });
    expect(byId.openrouter.problem).toMatch(/key/);
  });
  it('switches one on without touching the rest, records it, and counts at once', async () => {
    const { svc, creds, audit } = setup({ config: { claudeDailyCap: 7, chains: { scoring: [{ provider: 'groq', model: 'm1' }] } } });
    const after = await svc.save('u', { on: { groq: true } });
    expect(after.claudeDailyCap).toBe(7);
    expect(after.work.find((w) => w.kind === 'scoring')).toEqual({ kind: 'scoring', custom: true, chain: [{ provider: 'groq', model: 'm1' }] });
    expect(creds.invalidate).toHaveBeenCalledWith('u');
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect((await svc.save('u', { kind: 'scoring', chain: [] })).work[0].custom).toBe(false);
  });
  it('refuses what would cost money, does not exist, or leaves nothing on', async () => {
    const { svc } = setup();
    const chain = (provider: string, model: string) => svc.save('u', { kind: 'drafts', chain: [{ provider, model }] });
    await expect(chain('openrouter', 'anthropic/claude-opus')).rejects.toThrow(/free/);
    await expect(chain('bedrock', 'x')).rejects.toThrow(/Unknown/);
    await expect(chain('ollama', '--help')).rejects.toThrow(/Pick/);
    await expect(svc.save('u', { on: { gemini: false } })).rejects.toThrow(/at least one/);
    await expect(svc.save('u', { on: { evil: true } as any })).rejects.toThrow(/Unknown/);
  });
  it('compares the local model while it is off, but sends the resume nowhere else before it is switched on', async () => {
    const { svc, matching, creds } = setup();
    await expect(svc.compare('u', 'groq', 'm1')).rejects.toThrow(/Switch/);
    expect(matching.compareScores).not.toHaveBeenCalled();
    expect((await svc.compare('u', 'ollama', 'm1')).comparison).toBeTruthy();
    expect(creds.runWithUser.mock.calls.some((c) => c[2] === 'ollama')).toBe(true);
    await vi.waitFor(async () => expect((await svc.get('u')).comparison).toMatchObject({ state: 'done', scored: 12 }));
  });
  it('tells why a comparison or test failed', async () => {
    const { svc, matching, llm } = setup();
    matching.compareScores.mockRejectedValue(new LlmError('timeout', 'x'));
    await svc.compare('u', 'ollama', 'm1');
    await vi.waitFor(async () => expect((await svc.get('u')).comparison).toMatchObject({ state: 'failed', problem: 'It took too long to answer.' }));
    llm.generateText.mockRejectedValue(new LlmError('rate_limit', 'x', 3 * 3600_000));
    expect(await svc.test('u', 'claude_code', 'haiku')).toEqual({ working: false, message: 'Its limit is used up. It is back in about 3 hours.' });
  });
});
