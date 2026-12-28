import { describe, it, expect, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { AgentsController } from './agents.controller';

function setup() {
  const prisma: any = {
    qAEntry: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockImplementation(async (a: any) => ({ id: a.where.id, question: 'Do you drive?', answer: '', ...a.data })),
      delete: vi.fn().mockResolvedValue({}),
    },
  };
  const c = new AgentsController({} as any, {} as any, {} as any, {} as any, {} as any, prisma);
  return { c, prisma };
}

describe('Q&A bank', () => {
  it('lists only the signed-in user\'s entries, optionally by source', async () => {
    const { c, prisma } = setup();
    await c.listQAEntries('u1');
    expect(prisma.qAEntry.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1' });
    await c.listQAEntries('u1', 'ai');
    expect(prisma.qAEntry.findMany.mock.calls[1][0].where).toEqual({ userId: 'u1', source: 'ai' });
  });

  it("refuses to edit or delete someone else's entry", async () => {
    const { c, prisma } = setup();
    prisma.qAEntry.findFirst.mockResolvedValue(null);
    await expect(c.updateQAEntry('u1', 'e1', { answer: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.deleteQAEntry('u1', 'e1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.qAEntry.findFirst.mock.calls[0][0].where).toEqual({ id: 'e1', userId: 'u1' });
    expect(prisma.qAEntry.update).not.toHaveBeenCalled();
    expect(prisma.qAEntry.delete).not.toHaveBeenCalled();
  });

  it('marks an edited answer as yours, and a blank one as needing review', async () => {
    const { c, prisma } = setup();
    prisma.qAEntry.findFirst.mockResolvedValue({ id: 'e1' });
    expect((await c.updateQAEntry('u1', 'e1', { answer: 'Yes' })).source).toBe('user');
    expect((await c.updateQAEntry('u1', 'e1', { answer: '' })).source).toBe('pending_review');
  });
});
