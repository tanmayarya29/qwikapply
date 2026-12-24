import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InsightsService } from './insights.service';

function setup(app: any | null, cached: any | null = null) {
  const prisma = {
    application: { findFirst: vi.fn(async () => app), findMany: vi.fn(async () => []) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Go'] } })) },
    insightDoc: { findUnique: vi.fn(async () => cached), upsert: vi.fn(async () => ({})) },
  };
  const llm = {
    generateJSON: vi.fn(async (task: string, ..._rest: any[]) =>
      task && (llm as any).kind === 'follow'
        ? { subject: 'S', body: 'B' }
        : { questions: [{ question: 'q', why: 'w', answerOutline: 'a' }], topicsToReview: ['t'], companyNotes: ['n'] }),
  };
  return { svc: new InsightsService(prisma as any, llm as any), prisma, llm };
}
const baseApp = (o: any = {}) => ({
  id: 'a1', userId: 'u1', status: 'submitted', appliedAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date(),
  resume: null, user: { name: 'Me' }, job: { title: 'Eng', description: 'desc', company: { name: 'Acme' } }, ...o,
});

describe('InsightsService', () => {
  it('404s for foreign/unknown application on every endpoint', async () => {
    const { svc } = setup(null);
    await expect(svc.generatePrep('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.getPrep('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.generateFollowUp('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.getFollowUp('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('generates prep, stores it, then serves cache unless refresh', async () => {
    const { svc, prisma, llm } = setup(baseApp());
    const out: any = await svc.generatePrep('u1', 'a1');
    expect(out.questions).toHaveLength(1);
    expect(out.generatedAt).toBeTruthy();
    expect(prisma.insightDoc.upsert).toHaveBeenCalledTimes(1);

    const cachedDoc = { content: { cached: true } };
    const c = setup(baseApp(), cachedDoc);
    expect(await c.svc.generatePrep('u1', 'a1')).toEqual({ cached: true });
    expect(c.llm.generateJSON).not.toHaveBeenCalled();
    await c.svc.generatePrep('u1', 'a1', true);
    expect(c.llm.generateJSON).toHaveBeenCalledTimes(1);
    expect(llm.generateJSON.mock.calls[0][1]).toContain('NEVER invent');
  });

  it('GET prep 404s without cache, returns it with cache', async () => {
    await expect(setup(baseApp()).svc.getPrep('u1', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    expect(await setup(baseApp(), { content: { x: 1 } }).svc.getPrep('u1', 'a1')).toEqual({ x: 1 });
  });

  it('rejects follow-up for non-submitted statuses', async () => {
    for (const status of ['matched', 'failed', 'needs_input', 'rejected']) {
      await expect(setup(baseApp({ status })).svc.generateFollowUp('u1', 'a1')).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('drafts a follow-up with sendAfter = appliedAt + 7d and caches', async () => {
    const s = setup(baseApp({ status: 'interviewing' }));
    (s.llm as any).kind = 'follow';
    const out: any = await s.svc.generateFollowUp('u1', 'a1');
    expect(out).toEqual({ subject: 'S', body: 'B', sendAfter: '2026-11-08T00:00:00.000Z' });
    expect(s.prisma.insightDoc.upsert).toHaveBeenCalled();
    const c = setup(baseApp(), { content: { subject: 'cached' } });
    expect(await c.svc.generateFollowUp('u1', 'a1')).toEqual({ subject: 'cached' });
    expect(c.llm.generateJSON).not.toHaveBeenCalled();
  });
});
