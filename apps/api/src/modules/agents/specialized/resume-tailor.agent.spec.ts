import { describe, expect, it, vi } from 'vitest';
import { LlmError } from '../../llm/llm.types';
import { readTailored, ResumeTailorAgent } from './resume-tailor.agent';

describe('ResumeTailorAgent', () => {
  it('passes on that AI is used up, so that the application can wait', async () => {
    const used = new LlmError('rate_limit', 'All are cooling down', 60_000);
    const llm: any = { generate: vi.fn(async () => { throw used; }) };
    const agent = new ResumeTailorAgent(llm, {} as any, {} as any, {} as any);
    await expect(agent.tailorForJob('u1', 'j1', 'A job')).rejects.toBe(used);
  });
});

describe('readTailored', () => {
  const resume = { summary: 'Engineer', experience: [] };
  it('finds the resume however a model wraps it', () => {
    const json = JSON.stringify(resume);
    for (const raw of [json, '```json\n' + json + '\n```', resume, JSON.stringify(json), JSON.stringify({ id: 'r', content: resume })]) {
      expect(readTailored(raw)).toEqual(resume);
    }
  });
  it('refuses what holds no resume', () => {
    for (const raw of ['{"summary": "cut o', 'oops', '[]', '{}', undefined]) expect(readTailored(raw)).toBeNull();
  });
});
