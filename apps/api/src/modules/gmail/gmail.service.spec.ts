import { describe, it, expect, vi } from 'vitest';
import { GmailService } from './gmail.service';

const make = (row: any) =>
  new GmailService({ get: vi.fn() } as any, { gmailConfig: { findUnique: vi.fn(async () => row) } } as any, { isEncrypted: () => false } as any, {} as any);

describe('GmailService.waitForSecurityCode', () => {
  it('returns null immediately when Gmail is not connected', async () => {
    const t = Date.now();
    expect(await make(null).waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 60_000 })).toBeNull();
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('returns null for an inactive or credential-less config', async () => {
    expect(await make({ status: 'error', accessToken: 'x' }).waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 50 })).toBeNull();
    expect(await make({ status: 'active' }).waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 50 })).toBeNull();
  });

  it('builds a sender + time-window query', () => {
    const q = make(null).securityCodeQuery(new Date('2026-11-17T10:00:00Z'));
    expect(q).toContain('from:(greenhouse-mail.io');
    expect(q).toMatch(/after:\d{10}$/);
  });
});
