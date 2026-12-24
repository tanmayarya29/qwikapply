import { describe, expect, it, vi } from 'vitest';
import { RETENTION_BATCH_SIZE, RetentionService } from './retention.service';

function build(opts: { objects?: { name: string; lastModified: Date }[]; live?: string[]; lock?: boolean; env?: Record<string, unknown> } = {}) {
  const table = (rows: () => { id: string }[]) => ({
    findMany: vi.fn(async () => rows()),
    deleteMany: vi.fn(async ({ where }: any) => ({ count: where.id.in.length })),
  });
  const llmBatches = [RETENTION_BATCH_SIZE, 3];
  const prisma: any = {
    llmUsage: table(() => Array.from({ length: llmBatches.shift() ?? 0 }, (_, i) => ({ id: `l${i}` }))),
    auditLog: table(() => [{ id: 'a1' }]),
    notification: table(() => [{ id: 'n1' }, { id: 'n2' }]),
    inboxItem: table(() => []),
    application: { findMany: vi.fn(async () => (opts.live ?? []).map((id) => ({ id }))) },
  };
  const storage: any = {
    listObjects: vi.fn(async () => opts.objects ?? []),
    deleteObjects: vi.fn(async () => 0),
  };
  const ephemeral: any = { acquireLock: vi.fn(async () => opts.lock ?? true) };
  const audit: any = { record: vi.fn(async () => {}) };
  const config: any = { get: (k: string, d?: unknown) => opts.env?.[k] ?? d };
  return { svc: new RetentionService(prisma, storage, ephemeral, audit, config), prisma, storage, ephemeral, audit };
}

const NOW = new Date('2026-11-17T00:00:00Z');
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe('RetentionService', () => {
  it('deletes each table older than its default cutoff, in batches', async () => {
    const { svc, prisma } = build();
    const res = await svc.run(NOW);
    expect(res).toMatchObject({ llmUsage: RETENTION_BATCH_SIZE + 3, auditLogs: 1, notifications: 2, inboxItems: 0 });
    expect(prisma.llmUsage.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.llmUsage.findMany.mock.calls[0][0].where.createdAt.lt).toEqual(days(90));
    expect(prisma.auditLog.findMany.mock.calls[0][0].where.createdAt.lt).toEqual(days(365));
    const notif = prisma.notification.findMany.mock.calls[0][0].where;
    expect(notif.readAt).toEqual({ not: null });
    expect(notif.createdAt.lt).toEqual(days(90));
    const inbox = prisma.inboxItem.findMany.mock.calls[0][0].where;
    expect(inbox.status.in).toEqual(['answered', 'dismissed', 'expired']);
    expect(inbox.updatedAt.lt).toEqual(days(90));
  });

  it('honours RETENTION_* overrides', async () => {
    const { svc, prisma } = build({ env: { RETENTION_LLM_USAGE_DAYS: '30', RETENTION_AUDIT_DAYS: 'bogus' } });
    await svc.run(NOW);
    expect(prisma.llmUsage.findMany.mock.calls[0][0].where.createdAt.lt).toEqual(days(30));
    expect(prisma.auditLog.findMany.mock.calls[0][0].where.createdAt.lt).toEqual(days(365));
  });

  it('deletes only old screenshots of terminal applications', async () => {
    const objects = [
      { name: 'screenshots/u1/appDone/a.png', lastModified: days(200) },
      { name: 'screenshots/u1/appLive/b.png', lastModified: days(200) },
      { name: 'screenshots/u1/appDone/new.png', lastModified: days(5) },
      { name: 'screenshots/odd.png', lastModified: days(200) },
    ];
    const { svc, storage, prisma } = build({ objects, live: ['appLive'] });
    const res = await svc.run(NOW);
    expect(res.screenshots).toBe(1);
    expect(storage.deleteObjects).toHaveBeenCalledWith(['screenshots/u1/appDone/a.png']);
    expect(prisma.application.findMany.mock.calls[0][0].where.status.notIn).toContain('submitted');
  });

  it('records an audit entry and skips when another instance holds the lock', async () => {
    const ran = build();
    await ran.svc.runDaily();
    expect(ran.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'system.retention_run', actor: 'system' }));
    const held = build({ lock: false });
    expect(await held.svc.runDaily()).toBeNull();
    expect(held.prisma.llmUsage.findMany).not.toHaveBeenCalled();
  });
});
