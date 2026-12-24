import { describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AuditService, sanitizeMeta } from './audit.service';

describe('AuditService', () => {
  it('persists an entry and strips secret-looking meta keys', async () => {
    const create = vi.fn(async () => ({}));
    const svc = new AuditService({ auditLog: { create } } as any);
    await svc.record({ userId: 'u1', actor: 'u1', action: 'x', meta: { ok: 1, password: 'p', apiKey: 'k', encryptedKey: 'e' } });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', action: 'x', meta: { ok: 1 } }) });
    expect(sanitizeMeta({ Authorization: 'x', fine: true })).toEqual({ fine: true });
  });

  it('never throws when the write fails', async () => {
    const svc = new AuditService({ auditLog: { create: vi.fn(async () => { throw new Error('db'); }) } } as any);
    await expect(svc.record({ actor: 'system', action: 'x' })).resolves.toBeUndefined();
  });

  it('caps list() size', async () => {
    const findMany = vi.fn(async () => []);
    await new AuditService({ auditLog: { findMany } } as any).list({ userId: 'u1', limit: 9999 });
    expect((findMany.mock.calls[0] as any)[0].take).toBe(200);
  });
});

describe('AdminAuditInterceptor', () => {
  const ctx = (method: string, url: string) => ({
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: url, user: { sub: 'admin1' }, body: { default: [] }, ip: '5.5.5.5' }) }),
  }) as any;

  it('audits a successful PUT /ai/routing as the admin', async () => {
    const record = vi.fn(async () => {});
    const i = new AdminAuditInterceptor({ record } as any);
    await new Promise((r) => i.intercept(ctx('PUT', '/api/v1/ai/routing'), { handle: () => of(1) }).subscribe({ complete: () => r(null) }));
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ actor: 'admin:admin1', action: 'admin.llm_routing_changed', userId: null }));
  });

  it('ignores other routes', async () => {
    const record = vi.fn(async () => {});
    const i = new AdminAuditInterceptor({ record } as any);
    await new Promise((r) => i.intercept(ctx('GET', '/api/v1/ai/routing'), { handle: () => of(1) }).subscribe({ complete: () => r(null) }));
    expect(record).not.toHaveBeenCalled();
  });
});

describe('AuditService.list email resolution', () => {
  it('adds actor and target emails for user ids, leaves system and unknown ids null', async () => {
    const rows = [
      { id: '1', actor: 'u1', target: 'u2', action: 'auth.terms_accepted' },
      { id: '2', actor: 'admin:u1', target: 'gone', action: 'admin.user_suspended' },
      { id: '3', actor: 'system', target: null, action: 'system.retention_run' },
    ];
    const prisma: any = {
      auditLog: { findMany: vi.fn(async () => rows) },
      user: { findMany: vi.fn(async () => [{ id: 'u1', email: 'admin@example.com' }, { id: 'u2', email: 'user@example.com' }]) },
    };
    const svc = new AuditService(prisma);
    const out: any[] = await svc.list({});
    expect(out.map((r) => [r.actorEmail, r.targetEmail])).toEqual([
      ['admin@example.com', 'user@example.com'],
      ['admin@example.com', null],
      [null, null],
    ]);
    expect(prisma.user.findMany.mock.calls[0][0].where.id.in.sort()).toEqual(['gone', 'u1', 'u2']);
  });
});
