import { describe, it, expect, vi } from 'vitest';
import * as imaps from 'imap-simple';
import { GmailService, signInProblem } from './gmail.service';

vi.mock('imap-simple', () => ({ connect: vi.fn() }));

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

describe('connecting with an app password', () => {
  it('names the server it wants, and accepts the password as Google shows it', async () => {
    const upsert = vi.fn();
    const service = new GmailService({ get: vi.fn() } as any, { gmailConfig: { upsert } } as any, { encrypt: (s: string) => `enc:${s}`, isEncrypted: () => false } as any, {} as any);
    const connect = vi.mocked(imaps.connect);
    connect.mockResolvedValue({ end: vi.fn() } as any);
    await service.configureIMAP('u1', 'a@b.example', ' abcd\u00a0efgh ijkl mnop\n');
    expect(connect.mock.calls[0][0].imap).toMatchObject({ host: 'imap.gmail.com', password: 'abcdefghijklmnop', tlsOptions: { servername: 'imap.gmail.com' } });
    expect(upsert.mock.calls[0][0].create).toMatchObject({ imapPassword: 'enc:abcdefghijklmnop', status: 'active' });
  });
  it.each([
    [{ source: 'authentication', message: 'Invalid credentials (Failure)' }, true, /didn’t accept/],
    [{ source: 'authentication', message: 'Your account is not enabled for IMAP use.' }, true, /turned off/],
    [{ code: 'DEPTH_ZERO_SELF_SIGNED_CERT', source: 'socket' }, false, /wasn’t secure/],
    [{ code: 'ENOTFOUND' }, false, /online/],
    [{ code: 'ECONNREFUSED' }, false, /port 993/],
    [new Error('connection timed out. timeout = 10000 ms'), false, /port 993/],
    [new Error('Connection ended unexpectedly'), false, /closed the connection/],
  ])('says what went wrong (%#)', (err, refused, message) => {
    const p = signInProblem(err);
    expect(p.refused).toBe(refused);
    expect(p.message).toMatch(message);
  });
});

describe('the test email', () => {
  function setup(readBack: (text: string) => string[]) {
    const svc = Object.create(GmailService.prototype) as any;
    svc.logger = { warn: vi.fn(), log: vi.fn() };
    svc.sender = vi.fn(async () => ({ email: 'me@example.com', canSend: true }));
    let text = '';
    svc.sendAsUser = vi.fn(async (_u: string, mail: any) => { text = mail.text; });
    svc.answersTo = vi.fn(async () => readBack(text).map((t) => ({ text: t })));
    return svc;
  }

  it('goes only to the user and works when it is read back', async () => {
    const svc = setup((t) => ['older mail', t]);
    expect(await svc.sendTest('u1', [0])).toMatchObject({ working: true });
    expect(svc.sendAsUser.mock.calls[0][1].to).toBe('me@example.com');
  });

  it('says which half failed', async () => {
    expect((await setup(() => ['older mail']).sendTest('u1', [0, 0])).message).toMatch(/was sent, but we haven’t found it/);
    const refused = setup(() => []);
    refused.sendAsUser.mockRejectedValue(new Error('no'));
    expect((await refused.sendTest('u1', [0])).message).toMatch(/didn’t send/);
  });
});
