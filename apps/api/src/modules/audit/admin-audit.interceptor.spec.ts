import { describe, expect, it, vi } from 'vitest';
import { lastValueFrom, of } from 'rxjs';
import { AdminAuditInterceptor } from './admin-audit.interceptor';

async function actionFor(method: string, path: string) {
  const audit = { record: vi.fn() };
  const req = { method, originalUrl: `/api/v1${path}`, user: { sub: 'a1' }, body: {}, ip: '9.9.9.9' };
  const ctx = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
  await lastValueFrom(new AdminAuditInterceptor(audit as any).intercept(ctx as any, { handle: () => of('done') }));
  return audit.record.mock.calls[0]?.[0].action;
}

describe('AdminAuditInterceptor', () => {
  it.each([
    ['PUT', '/ai/routing', 'admin.llm_routing_changed'],
    ['POST', '/companies', 'admin.companies_changed'],
    ['POST', '/companies/bulk-delete', 'admin.companies_changed'],
    ['PATCH', '/companies/c1', 'admin.companies_changed'],
    ['DELETE', '/companies/c1', 'admin.companies_changed'],
    ['PUT', '/companies/c1/ats', 'admin.companies_changed'],
    ['POST', '/companies/c1/ats/detect', 'admin.companies_changed'],
    ['POST', '/scraper/run-all', 'admin.job_sync_started'],
    ['POST', '/discovery/sync', 'admin.job_sync_started'],
  ])('logs %s %s', async (method, path, action) => expect(await actionFor(method, path)).toBe(action));

  it.each([
    ['GET', '/companies/c1'],
    ['POST', '/discovery/follow'],
    ['DELETE', '/discovery/follows/f1'],
  ])('leaves %s %s alone', async (method, path) => expect(await actionFor(method, path)).toBeUndefined());
});
