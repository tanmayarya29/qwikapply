import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import { AccountService } from './account.service';
import { DeleteAccountDto } from './account.dto';
import { stripSecrets } from './redact';

const SECRETS = ['pw-hash', 'access-tok', 'refresh-tok', 'imap-pw', 'enc-creds', 'enc-cookies', 'enc-key', 'tok-hash', 'cus_secret', 'sub_secret', 'fingerprint'];

function setup(userRole = 'user') {
  const findMany = (rows: any[] = []) => vi.fn(async () => rows);
  const prisma: any = {
    user: {
      // Deliberately leaks secrets: the export must strip them even if a select list regresses.
      findUnique: vi.fn(async () => ({ id: 'u1', email: 'a@b.c', name: 'A', role: userRole, password: 'pw-hash' })),
      count: vi.fn(async () => 2),
      delete: vi.fn(async () => ({})),
    },
    resume: { findMany: findMany([{ id: 'r1', name: 'cv', fileUrl: 'resumes/u1/cv.pdf' }]) },
    application: { findMany: findMany([{ id: 'a1', status: 'applied', timeline: [{ status: 'applied' }], job: { title: 'Eng', company: { name: 'Acme' } } }]) },
    qAEntry: { findMany: findMany([{ question: 'q', answer: 'a' }]) },
    inboxItem: { findMany: findMany() },
    notification: { findMany: findMany() },
    notificationSettings: { findUnique: vi.fn(async () => null) },
    autopilotSettings: { findUnique: vi.fn(async () => ({ mode: 'review', dailyCap: 5 })) },
    applicationProfile: { findUnique: vi.fn(async () => null) },
    careerMonitor: { findMany: findMany([{ company: { name: 'Acme' } }]) },
    jobPreference: { findUnique: vi.fn(async () => null) },
    discoveredQuestion: { findMany: findMany() },
    platformAccount: { findMany: findMany([{ id: 'p1', platform: 'greenhouse', password: 'pw-hash', credentialsEncrypted: 'enc-creds' }]) },
    gmailConfig: { findUnique: vi.fn(async () => ({ email: 'g@x.y', accessToken: 'access-tok', refreshToken: 'refresh-tok', imapPassword: 'imap-pw' })) },
    extensionDevice: { findMany: findMany([{ id: 'd1', tokenHash: 'tok-hash' }]) },
    userProviderKey: { findMany: findMany([{ provider: 'openai', hint: '1234', encryptedKey: 'enc-key' }]) },
    subscription: { findUnique: vi.fn(async () => ({ plan: 'pro', stripeCustomerId: 'cus_secret', stripeSubscriptionId: 'sub_secret' })) },
    llmUsage: {
      groupBy: vi.fn(async () => [{ task: 'qa_agent', provider: 'gemini', _count: { _all: 2 }, _sum: { inputTokens: 10, outputTokens: 5 } }]),
      aggregate: vi.fn(async () => ({ _count: { _all: 2 }, _sum: { inputTokens: 10, outputTokens: 5 } })),
      deleteMany: vi.fn(async () => ({})),
    },
    jobLead: { findMany: findMany([{ source: 'linkedin', title: 'SRE' }]) },
    outreachMessage: { findMany: findMany([{ kind: 'referral', text: 'Hi' }]) },
    recruiterEmail: { findMany: findMany([]) },
    recruiterEmailBlock: { findMany: findMany([]) },
    linkedInConnection: { findMany: findMany([]) },
    connectionAsk: { findMany: findMany([]) },
    linkedInReach: { findMany: findMany([]) },
    siteProfile: { findMany: findMany([]) },
    govJobSave: { findMany: findMany([]) },
    govDocument: { findMany: findMany([{ kind: 'photo', objectKey: 'gov-documents/u1/d1' }]) },
    govDetails: { findUnique: vi.fn(async () => null) },
    personalAnswers: { findUnique: vi.fn(async () => null) },
    auditLog: { findMany: findMany([{ action: 'auth.login.success' }]) },
    browserSession: { findMany: findMany([{ cookiesEncrypted: 'enc-cookies', fingerprintJson: 'fingerprint' }]) },
    $transaction: vi.fn(async (ops: any[]) => Promise.all(ops)),
  };
  const audit = { record: vi.fn(async () => {}), list: vi.fn(async () => []), listRaw: vi.fn(async () => []) };
  const billing = { cancelForUser: vi.fn(async () => true) };
  return { svc: new AccountService(prisma, audit as any, billing as any), prisma, audit, billing };
}

describe('AccountService.export', () => {
  it('contains the user data and none of the secrets', async () => {
    const { svc, audit } = setup();
    const out = await svc.export('u1', '1.1.1.1');
    const json = JSON.stringify(out);
    for (const s of SECRETS) expect(json).not.toContain(s);
    expect(out.user.email).toBe('a@b.c');
    expect(out.applications[0].timeline).toHaveLength(1);
    expect(out.outreach).toEqual([{ kind: 'referral', text: 'Hi' }]);
    expect(out.jobLeads).toEqual([{ source: 'linkedin', title: 'SRE' }]);
    expect(out.outreach).toEqual([{ kind: 'referral', text: 'Hi' }]);
    expect(out.jobLeads).toEqual([{ source: 'linkedin', title: 'SRE' }]);
    expect(out.follows).toHaveLength(1);
    expect(out.qaBank).toHaveLength(1);
    expect(out.autopilot).toMatchObject({ mode: 'review' });
    expect(out.usage).toMatchObject({ calls: 2, inputTokens: 10, outputTokens: 5 });
    expect(out.aiKeys).toEqual([{ provider: 'openai', hint: '1234' }]);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'account.export', userId: 'u1' }));
  });

  it('never asks the DB for secret columns', async () => {
    const { svc, prisma } = setup();
    await svc.export('u1');
    const selected = (m: any) => JSON.stringify((m.mock.calls[0] as any)[0].select ?? {});
    expect(selected(prisma.platformAccount.findMany)).not.toMatch(/password|credentialsEncrypted/);
    expect(selected(prisma.gmailConfig.findUnique)).not.toMatch(/accessToken|refreshToken|imapPassword/);
    expect(selected(prisma.extensionDevice.findMany)).not.toMatch(/tokenHash/);
    expect(selected(prisma.userProviderKey.findMany)).not.toMatch(/encryptedKey/);
    expect(selected(prisma.user.findUnique)).not.toMatch(/password/);
  });

  it('stripSecrets works at any depth and keeps dates', () => {
    const d = new Date();
    expect(stripSecrets({ a: [{ password: 'x', ok: 1, d }], b: { accessToken: 't', c: 2 } })).toEqual({ a: [{ ok: 1, d }], b: { c: 2 } });
  });
});

describe('AccountService.delete', () => {
  it('requires the exact confirmation', async () => {
    const { svc, prisma } = setup();
    for (const bad of ['', 'delete', 'yes']) {
      await expect(svc.delete('u1', bad)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.user.delete).not.toHaveBeenCalled();
    const dto = Object.assign(new DeleteAccountDto(), { confirm: 'nope' });
    expect((await validate(dto)).length).toBeGreaterThan(0);
    expect((await validate(Object.assign(new DeleteAccountDto(), { confirm: 'DELETE' }))).length).toBe(0);
  });

  it('audits first, cancels billing, deletes usage and the user, and reports orphaned files', async () => {
    const { svc, prisma, audit, billing } = setup();
    const order: string[] = [];
    audit.record.mockImplementation(async () => { order.push('audit'); });
    prisma.user.delete.mockImplementation(async () => { order.push('delete'); return {}; });
    const res = await svc.delete('u1', 'DELETE', '9.9.9.9');
    expect(order).toEqual(['audit', 'delete']);
    expect(billing.cancelForUser).toHaveBeenCalledWith('u1');
    expect(prisma.llmUsage.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'account.delete', ip: '9.9.9.9' }));
    expect(res).toEqual({ deleted: true, storageObjectsPendingDeletion: 2 });
  });

  it('refuses to delete the last admin', async () => {
    const { svc, prisma } = setup('admin');
    prisma.user.count.mockResolvedValue(1);
    await expect(svc.delete('u1', 'DELETE')).rejects.toThrow(/last admin/);
    expect(prisma.user.delete).not.toHaveBeenCalled();
  });
});
