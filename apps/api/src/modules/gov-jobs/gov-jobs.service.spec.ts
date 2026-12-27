import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { GovJobsService } from './gov-jobs.service';

const NOW = new Date('2030-01-01T03:30:00Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000);

function setup(over: Record<string, any> = {}) {
  const prisma: any = {
    govJob: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => null), upsert: vi.fn(async (a: any) => ({ id: 'j1', ...a.create })), updateMany: vi.fn(async () => ({ count: 0 })), deleteMany: vi.fn() },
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

  it('reads each list on its own clock, and never UPSC’s while it refuses us', async () => {
    const runs: Record<string, any> = {
      'gov-read:ibps': { ok: true, startedAt: new Date(NOW.getTime() - 5 * 3_600_000) },
      'gov-read:isro': { ok: false, error: 'fetch failed', startedAt: new Date(NOW.getTime() - 30 * 60_000 + 37) },
      'gov-read:rrc-wr': { ok: false, error: 'HTTP 403 for https://www.rrc-wr.com/', startedAt: new Date(NOW.getTime() - 5 * 3_600_000) },
    };
    const { service } = setup({ scheduledJob: { findUnique: vi.fn(async (a: any) => runs[a.where.name] ?? null), upsert: vi.fn() } });
    const readers = (service as any).readers;
    for (const k of Object.keys(readers)) readers[k] = vi.fn(async () => 1);
    readers.barc = vi.fn(async () => { throw new Error('down'); });
    (service as any).ephemeral = { acquireLock: async () => true };
    expect(await service.readOnSchedule(NOW)).toEqual(['isro', 'rrc-sr', 'rrc-nwr', 'bhel', 'ssc', 'uppsc']); // IBPS is fresh, Western Railway refused, BARC failed alone
  });

  it('says which sites are listed, when they were read, and why the others are not', async () => {
    const { service } = setup({
      govJob: { findMany: async () => [], groupBy: async () => [{ source: 'isro', _max: { checkedAt: inDays(-1) } }] },
      scheduledJob: { findMany: async () => [{ name: 'gov-read:ibps', ok: true, finishedAt: NOW }, { name: 'gov-read:isro', ok: false, startedAt: NOW, finishedAt: NOW }, { name: 'gov-read:bhel', ok: false, error: 'no dates in https://x.pdf', startedAt: NOW, finishedAt: NOW }] },
    });
    const { sites, readAt } = await service.list('u1', NOW);
    const site = (n: string) => sites.find((s) => s.name === n);
    expect(readAt).toEqual(NOW);
    expect(site('IBPS')).toMatchObject({ listed: true, readAt: NOW, note: 'Nothing open right now.' });
    expect(site('ISRO')).toMatchObject({ listed: true, readAt: inDays(-1), note: expect.stringContaining('could not read') });
    expect(site('BHEL')).toMatchObject({ listed: true, readAt: NOW, note: expect.stringContaining('no dates we can read') });
    expect(site('BARC')).toMatchObject({ listed: false, readAt: null });
    expect(site('Union Public Service Commission')).toMatchObject({ listed: false, note: expect.stringContaining('refuses') });
  });

  it('keeps open and undated openings, and drops closed ones', async () => {
    const { service, prisma } = setup();
    const o = { title: 'T', recruiter: 'R', organisation: null, sector: 'research' as const, noticeNo: null, noticeUrl: 'https://x.gov.in/', applyUrl: 'https://x.gov.in/', pdfUrl: null };
    const kept = await service.keepOpenings('isro', [
      { ...o, ref: 'open', opensAt: null, closesAt: inDays(3) }, { ...o, ref: 'closed', opensAt: null, closesAt: inDays(-3) },
      { ...o, ref: 'undated', opensAt: inDays(-3), closesAt: null }, { ...o, ref: 'nothing', opensAt: null, closesAt: null },
    ], [], NOW);
    expect(kept).toBe(2);
    expect(prisma.govJob.upsert.mock.calls.map((c: any[]) => [c[0].where.sourceRef, c[0].create.source, c[0].create.sector])).toEqual([['isro:open', 'isro', 'research'], ['isro:undated', 'isro', 'research']]);
  });

  it('takes a new last date from a later notice, and drops the old one when the new one cannot be read', async () => {
    const { service, prisma } = setup();
    const facts = (closesAt: Date | null) => ({ opensAt: inDays(-10), closesAt, noticeNo: null, vacancies: null, ageLimits: null, qualifications: [], feeRupees: null, feeExempt: null });
    const texts: Record<string, any> = { first: facts(inDays(-1)), extended: facts(inDays(9)), unclear: facts(null), empty: { ...facts(null), opensAt: null } };
    (service as any).readNotice = vi.fn(async (u: string) => texts[u]);
    const o = { title: 'T', recruiter: 'BHEL', organisation: null, sector: 'psu' as const, noticeNo: null, opensAt: null, closesAt: null, noticeUrl: 'x', applyUrl: 'x', pdfUrl: 'first' };
    const read = service.keepOpenings('bhel', [
      { ...o, ref: 'closed' }, { ...o, ref: 'longer', change: { url: 'extended', extended: true } },
      { ...o, ref: 'unknown', change: { url: 'unclear', extended: true } }, { ...o, ref: 'other change', change: { url: 'unclear', extended: false } },
      { ...o, ref: 'no dates', pdfUrl: 'empty' },
    ], [], NOW);
    await expect(read).rejects.toThrow('no dates in empty');
    expect(prisma.govJob.upsert.mock.calls.map((c: any[]) => [c[0].where.sourceRef, c[0].create.closesAt])).toEqual([['bhel:longer', inDays(9)], ['bhel:unknown', null]]);
    expect(prisma.govJob.updateMany).toHaveBeenCalledWith({ where: { sourceRef: 'bhel:closed' }, data: { closesAt: inDays(-1) } }); // one we already show goes too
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

  it('queues saved/applying official jobs first, drops applied/expired/unofficial links', async () => {
    const base = { source: 'ssc', sector: 'central', kind: 'post', organisation: null, recruiter: 'SSC', noticeNo: null, vacancies: null, payLevel: null, ageLimits: null, qualifications: [], feeRupees: 100, feeExempt: null, departmental: false, opensAt: inDays(-2), examDate: null, noticeUrl: 'https://ssc.gov.in/', checkedAt: NOW };
    const { service } = setup({
      govJob: {
        findMany: async () => [
          { ...base, id: 'applied', title: 'Done', applyUrl: 'https://ssc.gov.in/a', closesAt: inDays(5), saves: [{ status: 'applied' }] },
          { ...base, id: 'unofficial', title: 'Fake', applyUrl: 'https://not-official.example/a', closesAt: inDays(5), saves: [{ status: 'saved' }] },
          { ...base, id: 'open1', title: 'Open 1', applyUrl: 'https://ssc.gov.in/o1', closesAt: inDays(5), saves: [] },
          { ...base, id: 'saved1', title: 'Saved 1', applyUrl: 'https://ibps.in/s1', closesAt: inDays(3), saves: [{ status: 'saved' }] },
          { ...base, id: 'closed', title: 'Closed', applyUrl: 'https://ibps.in/c', closesAt: inDays(-1), saves: [{ status: 'saved' }] },
        ],
        groupBy: async () => [],
      },
      scheduledJob: { findMany: async () => [] },
    });
    const q = await service.queue('u1', NOW);
    expect(q.savedOnly).toBe(true);
    expect(q.savedCount).toBe(1);
    expect(q.openCount).toBe(2);
    expect(q.jobs.map((j) => j.id)).toEqual(['saved1']);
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
