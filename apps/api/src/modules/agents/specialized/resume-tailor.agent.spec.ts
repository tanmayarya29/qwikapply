import { describe, expect, it, vi } from 'vitest';
import { LlmError } from '../../llm/llm.types';
import { ResumeTailorAgent } from './resume-tailor.agent';

describe('ResumeTailorAgent', () => {
  it('passes on that AI is used up, so that the application can wait', async () => {
    const used = new LlmError('rate_limit', 'All are cooling down', 60_000);
    const llm: any = { generate: vi.fn(async () => { throw used; }) };
    const agent = new ResumeTailorAgent(llm, {} as any, {} as any, {} as any);
    await expect(agent.tailorForJob('u1', 'j1', 'A job')).rejects.toBe(used);
  });
});
