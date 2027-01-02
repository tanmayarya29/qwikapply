import { EventEmitter } from 'events';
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

describe('a code from a job site', () => {
  const now = Date.now();
  const mail = (from: string, code: string, at = now) => ({
    parts: [{ which: '', body: `From: ${from}\r\nDate: ${new Date(at).toUTCString()}\r\nSubject: Your code\r\n\r\nYour verification code is ${code}.\r\n` }],
  });
  const look = async (mails: object[]) => {
    const end = vi.fn();
    vi.mocked(imaps.connect).mockResolvedValue({ openBox: vi.fn(), search: vi.fn(async () => mails), end } as any);
    const r = await make({ status: 'active', email: 'me@example.com', imapPassword: 'x' }).findSiteCode('u1', 'careers.acme.com', new Date(now - 60_000));
    expect(end).toHaveBeenCalled();
    vi.mocked(imaps.connect).mockReset();
    return r;
  };
  it('takes the newest from that site, and nothing older or from anyone else', async () => {
    const mails = [mail('no-reply@acme.com', '111111', now - 600_000), mail('no-reply@acme.com', '222222', now - 30_000), mail('no-reply@acme.com', '333333'), mail('"careers@acme.com" <x@evil.example>', '444444')];
    expect(await look(mails)).toEqual({ mailbox: true, code: '333333' });
    expect(await look([mails[0]!, mails[3]!])).toEqual({ mailbox: true, code: null });
  });
  it('says when there is no mailbox', async () => {
    expect(await make(null).findSiteCode('u1', 'careers.acme.com', new Date())).toEqual({ mailbox: false, code: null });
  });
  it('swallows and logs IMAP connection errors (e.g. ECONNRESET) instead of crashing the process', async () => {
    const conn = Object.assign(new EventEmitter(), {
      openBox: vi.fn(),
      search: vi.fn(async () => []),
      end: vi.fn(),
    });
    vi.mocked(imaps.connect).mockResolvedValueOnce(conn as any);
    const svc = make({ status: 'active', email: 'me@example.com', imapPassword: 'x' });
    const warn = vi.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    await svc.findSiteCode('u1', 'careers.acme.com', new Date(now - 60_000));
    expect(() => conn.emit('error', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ECONNRESET'));
    vi.mocked(imaps.connect).mockReset();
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

describe('security code claiming', () => {
  it('never hands the same emailed security code to two concurrent runs', async () => {
    const svc = Object.create(GmailService.prototype) as any;
    svc.logger = { warn: vi.fn(), log: vi.fn() };
    svc.claimedCodes = new Map<string, number>();
    svc.oauth2Client = null;
    svc.loadConfig = vi.fn(async () => ({ status: 'active', email: 'me@example.com', imapPassword: 'pw' }));
    const codes = ['Ab12Cd34', 'Ab12Cd34', 'Ef56Gh78'];
    svc.scanImapForSecurityCode = vi.fn(async (_c: any, _s: any, _f: any, _co: any, skip: (c: string) => boolean) => {
      return codes.find((c) => !skip(c)) ?? null;
    });
    const first = await svc.waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 200, pollMs: 10, company: 'Roku' });
    const second = await svc.waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 200, pollMs: 10, company: 'Roku' });
    expect(first).toBe('Ab12Cd34');
    expect(second).toBe('Ef56Gh78');
  });

  it('does not claim a code when stop() is already true, and expires old claims', async () => {
    const svc = Object.create(GmailService.prototype) as any;
    svc.logger = { warn: vi.fn(), log: vi.fn() };
    svc.claimedCodes = new Map<string, number>();
    svc.oauth2Client = null;
    svc.loadConfig = vi.fn(async () => ({ status: 'active', email: 'me@example.com', imapPassword: 'pw' }));
    svc.scanImapForSecurityCode = vi.fn(async (_c: any, _s: any, _f: any, _co: any, skip: (c: string) => boolean) => (skip('Zz99Yy88') ? null : 'Zz99Yy88'));
    expect(await svc.waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 100, pollMs: 10, stop: () => true })).toBeNull();
    expect(svc.claimedCodes.size).toBe(0);
    // Simulate an expired claim; next caller should be allowed to reuse it.
    svc.claimedCodes.set(svc.codeKey('u1', 'Zz99Yy88'), Date.now() - 1000);
    expect(await svc.waitForSecurityCode('u1', { sinceDate: new Date(), timeoutMs: 100, pollMs: 10 })).toBe('Zz99Yy88');
  });
});

describe('GmailService.getLatestMessage & base64url decoding', () => {
  it('fetches headers only before downloading the newest IMAP message body and closes connection', async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce([{ attributes: { uid: 10 } }, { attributes: { uid: 42 } }])
      .mockResolvedValueOnce([
        {
          attributes: { uid: 42 },
          parts: [{ which: '', body: 'From: hr@acme.com\r\nSubject: Hi\r\nDate: Mon, 01 Jan 2026 00:00:00 GMT\r\n\r\nHello world\r\n' }],
        },
      ]);
    const end = vi.fn();
    vi.mocked(imaps.connect).mockResolvedValueOnce({ openBox: vi.fn(), search, end } as any);
    const res = await make({ status: 'active', email: 'me@example.com', imapPassword: 'pw' }).getLatestMessage('u1');
    expect(search).toHaveBeenNthCalledWith(1, [['ALL']], expect.objectContaining({ bodies: ['HEADER.FIELDS (FROM SUBJECT DATE)'] }));
    expect(search).toHaveBeenNthCalledWith(2, [['UID', '42']], expect.objectContaining({ bodies: [''] }));
    expect(end).toHaveBeenCalled();
    expect(res?.subject).toBe('Hi');
    expect(res?.snippet).toContain('Hello world');
    vi.mocked(imaps.connect).mockReset();
  });

  it('decodes base64url payloads (- and _) properly', () => {
    const svc = make(null) as any;
    const text = 'hello>>world??test';
    const b64url = Buffer.from(text, 'utf-8').toString('base64url');
    expect(b64url).toMatch(/[-_]/);
    expect(svc.extractGmailBody({ payload: { mimeType: 'text/plain', body: { data: b64url } } })).toBe(text);
  });
});

describe('employers’ answers over IMAP', () => {
  it('lists every sender and subject first, then reads each email once', async () => {
    const bodies: number[] = [];
    const search = vi.fn(async (criteria: any[], o: any) => {
      if (o.bodies.length) {
        const uids: number[] = criteria[0].slice(1);
        bodies.push(...uids);
        return uids.map((uid) => ({ attributes: { uid }, parts: [{ which: '', body: `From: hr@acme.com\r\nSubject: Mail ${uid}\r\nDate: Thu, 31 Dec 2026 00:00:00 GMT\r\n\r\nHello\r\n` }] }));
      }
      const [, what] = criteria;
      if (what[1] === 'greenhouse-mail.io') return Array.from({ length: 400 }, (_, i) => ({ attributes: { uid: i + 1 }, parts: [] }));
      return what[1] === 'codesignal.com' || what[1] === 'assessment' ? [{ attributes: { uid: 999 }, parts: [] }] : [];
    });
    vi.mocked(imaps.connect).mockResolvedValueOnce({ openBox: vi.fn(), search, end: vi.fn() } as any);
    const mails = await make({ status: 'active', email: 'me@example.com', imapPassword: 'pw' }).applicationMail('u1', new Date('2026-12-01'));
    expect(mails).toHaveLength(401);
    expect(mails[0].subject).toBe('Mail 999');
    expect(new Set(bodies).size).toBe(bodies.length);
    vi.mocked(imaps.connect).mockReset();
  });
});
