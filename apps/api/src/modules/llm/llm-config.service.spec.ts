import { describe, expect, it } from 'vitest';
import { LlmConfigService } from './llm-config.service';

function setup(o: { stored?: unknown; env?: Record<string, string>; keys?: string[] } = {}) {
  const prisma = { aiRoutingConfig: { findUnique: async () => (o.stored ? { config: o.stored } : null) } };
  const providers = ['anthropic', 'gemini', 'openai'].map((id) => ({ id, isConfigured: () => (o.keys ?? ['gemini']).includes(id) }));
  return new LlmConfigService(prisma as any, { get: (k: string) => o.env?.[k] } as any, { get: () => providers } as any);
}
const names = async (s: LlmConfigService, task: any) => (await s.getRoute(task)).map((e) => `${e.provider}:${e.model}`);

describe('built-in AI order', () => {
  it('scoring has a first model that no other work uses, and both have one to fall back on', async () => {
    const s = setup();
    const scoring = await names(s, 'job_match');
    const tailoring = await names(s, 'resume_tailor');
    expect(tailoring).not.toContain(scoring[0]);
    expect(scoring.length).toBeGreaterThan(1);
    expect(tailoring.length).toBeGreaterThan(1);
  });
  it('gives way to what an admin saved, then to the environment', async () => {
    const saved = [{ provider: 'gemini', model: 'mine' }];
    expect(await names(setup({ stored: { default: saved } }), 'job_match')).toEqual(['gemini:mine']);
    expect(await names(setup({ stored: { tasks: { job_match: saved } } }), 'job_match')).toEqual(['gemini:mine']);
    expect(await names(setup({ env: { AI_DEFAULT_ROUTE: 'openai:x' } }), 'job_match')).toEqual(['openai:x']);
  });
  it('uses only companies with a key', async () => {
    expect((await names(setup({ keys: ['anthropic', 'gemini'] }), 'job_match'))[0]).toMatch(/^anthropic:/);
    expect(await names(setup({ keys: [] }), 'job_match')).toEqual([]);
  });
});
