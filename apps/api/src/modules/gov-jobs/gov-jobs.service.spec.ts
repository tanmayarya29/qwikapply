import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { GovJobsService } from './gov-jobs.service';

const NOW = new Date('2030-01-01T03:30:00Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000);

function setup(over: Record<string, any> = {}) {
  const prisma: any = {
    govJob: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => null), upsert: vi.fn(async (a: any) => ({ id: 'j1', ...a.create })), deleteMany: vi.fn() },
    govJobSave: { findMany: vi.fn(async () => []), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
    ...over,
  };
  const notifications: any = { notify: vi.fn() };
  return { prisma, notifications, service: new GovJobsService(prisma, {} as any, notifications) };
}

describe('GovJobsService', () => {
  it('refuses a notice that is not on an official site', async () => {
    const { service, prisma } = setup();
    await expect(service.add('u1', { title: 'Clerk', url: 'https://sarkari.example/clerk' })).rejects.toThrow();
    expect(prisma.govJob.upsert).not.toHaveBeenCalled();
  });

  it('does not let a user save another user’s own entry', async () => {
    const { service, prisma } = setup();
    await expect(service.setStatus('u1', 'theirs', 'saved')).rejects.toThrow('Job not found');
    expect(prisma.govJob.findFirst.mock.calls[0][0].where).toMatchObject({ OR: [{ ownerId: null }, { ownerId: 'u1' }] });
  });

  it('does not read UPSC’s site while UPSC refuses it', async () => {
    const { service } = setup();
    expect(await service.readOnSchedule(NOW)).toBeNull();
    expect((await setup({ govJob: { findMany: async () => [] }, scheduledJob: { findUnique: async () => null } }).service.list('u1')).sites.some((s) => s.listed)).toBe(false);
  });

  it('refuses a file that is not a UPSC advertisement, and saves nothing', async () => {
    const { service, prisma } = setup();
    for (const f of [undefined, Buffer.from('hello'), Buffer.from('%PDF-1.4 broken')]) await expect(service.addNotice('u1', f)).rejects.toThrow();
    expect(prisma.govJob.upsert).not.toHaveBeenCalled();
  });

  it('reminds once per step, and says the last day is urgent', async () => {
    const save = (id: string, days: number, remindedDays: number | null) => ({ userId: 'u1', govJobId: id, remindedDays, govJob: { title: id, closesAt: inDays(days) } });
    const { service, prisma, notifications } = setup();
    prisma.govJobSave.findMany.mockResolvedValue([save('week', 6.5, null), save('told', 6, 7), save('three', 2.5, 7), save('last', 0.5, 3)]);
    expect(await service.remind(NOW)).toBe(3);
    const sent = notifications.notify.mock.calls.map((c: any[]) => [c[1].title, c[1].urgent]);
    expect(sent).toEqual([['week closes in 7 days', false], ['three closes in 3 days', false], ['last closes within a day', true]]);
    expect(prisma.govJobSave.findMany.mock.calls[0][0].where.status).toEqual({ not: 'applied' });
  });

  it('starts reminders again when the closing date moves', async () => {
    const { service, prisma } = setup();
    prisma.govJob.findUnique.mockResolvedValue({ id: 'j1', closesAt: inDays(1) });
    await (service as any).keep('upsc:post:1', NOW, { closesAt: inDays(1) });
    expect(prisma.govJobSave.updateMany).not.toHaveBeenCalled();
    await (service as any).keep('upsc:post:1', NOW, { closesAt: inDays(10) });
    expect(prisma.govJobSave.updateMany).toHaveBeenCalledWith({ where: { govJobId: 'j1' }, data: { remindedDays: null } });
  });
});
