import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionTasksService } from './extension-tasks.service';
import { detectPlatform, sha256 } from './device-token';

vi.mock('../../common/security/url-guard', () => ({
  assertPublicHttpUrl: vi.fn(async (u: string) => {
    if (u.includes('127.0.0.1')) throw new BadRequestException('URL host is not allowed');
    return new URL(u);
  }),
}));

function fakeEphemeral() {
  const m = new Map<string, { v: string; exp: number }>();
  return {
    set: vi.fn(async (k: string, v: string, ttl: number) => void m.set(k, { v, exp: Date.now() + ttl * 1000 })),
    consume: vi.fn(async (k: string) => {
      const e = m.get(k);
      m.delete(k);
      return e && e.exp > Date.now() ? e.v : null;
    }),
  };
}

describe('device link codes', () => {
  let eph: ReturnType<typeof fakeEphemeral>;
  let prisma: any;
  let audit: any;
  let svc: ExtensionDevicesService;
  beforeEach(() => {
    eph = fakeEphemeral();
    prisma = { extensionDevice: { create: vi.fn(async ({ data }: any) => ({ id: 'd1', ...data })) } };
    audit = { record: vi.fn(async () => {}) };
    svc = new ExtensionDevicesService(prisma, eph as any, audit as any);
  });

  it('issues an 8-char code and redeems it once, storing only the hash', async () => {
    const { code } = await svc.createLinkCode('u1');
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    const res = await svc.redeemCode(code.toLowerCase(), 'My Chrome', true);
    expect(res.deviceToken).toMatch(/^qwd_/);
    const data = prisma.extensionDevice.create.mock.calls[0][0].data;
    expect(data.userId).toBe('u1');
    expect(data.consentedAt).toBeInstanceOf(Date);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'extension.consent' }));
    expect(data.tokenHash).toBe(sha256(res.deviceToken));
    expect(JSON.stringify(data)).not.toContain(res.deviceToken);
    await expect(svc.redeemCode(code, undefined, true)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a link without consent and does not burn the code', async () => {
    const { code } = await svc.createLinkCode('u1');
    await expect(svc.redeemCode(code, 'x')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.redeemCode(code, 'x', false)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.extensionDevice.create).not.toHaveBeenCalled();
    await expect(svc.redeemCode(code, 'x', true)).resolves.toMatchObject({ deviceId: 'd1' });
  });

  it('rejects expired codes', async () => {
    vi.useFakeTimers();
    const { code } = await svc.createLinkCode('u1');
    vi.advanceTimersByTime(601_000);
    await expect(svc.redeemCode(code, undefined, true)).rejects.toBeInstanceOf(BadRequestException);
    vi.useRealTimers();
  });

  it('auto-apply opt-in: enabling stamps the device and audits, disabling clears it', async () => {
    prisma.extensionDevice.updateMany = vi.fn(async () => ({ count: 1 }));
    await expect(svc.setAutoApply('u1', 'd1', true)).resolves.toEqual({ enabled: true });
    let call = prisma.extensionDevice.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: 'd1', userId: 'u1', revokedAt: null });
    expect(call.data.autoApplyConsentedAt).toBeInstanceOf(Date);
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1', action: 'extension.auto_apply_on', target: 'd1' }));
    await expect(svc.setAutoApply('u1', 'd1', false)).resolves.toEqual({ enabled: false });
    call = prisma.extensionDevice.updateMany.mock.calls[1][0];
    expect(call.data.autoApplyConsentedAt).toBeNull();
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'extension.auto_apply_off' }));
  });

  it('auto-apply opt-in on an unknown/revoked device is a 404 and not audited', async () => {
    prisma.extensionDevice.updateMany = vi.fn(async () => ({ count: 0 }));
    await expect(svc.setAutoApply('u1', 'dX', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('revoke is scoped to the owner', async () => {
    prisma.extensionDevice.updateMany = vi.fn(async () => ({ count: 0 }));
    await expect(svc.revoke('u2', 'd1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.extensionDevice.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'd1', userId: 'u2' });
  });
});

describe('ExtensionDeviceGuard', () => {
  const ctx = (authorization?: string) => {
    const req: any = { headers: authorization ? { authorization } : {} };
    return { req, ctx: { switchToHttp: () => ({ getRequest: () => req }) } as any };
  };
  const device = (over: any = {}) => ({ id: 'd1', userId: 'u1', revokedAt: null, lastSeenAt: null, user: { id: 'u1', email: 'a@b.c', role: 'user' }, ...over });

  it('rejects missing / malformed header', async () => {
    const g = new ExtensionDeviceGuard({ extensionDevice: { findUnique: vi.fn() } } as any);
    await expect(g.canActivate(ctx().ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(g.canActivate(ctx('Bearer x').ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects unknown and revoked tokens', async () => {
    const findUnique = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(device({ revokedAt: new Date() }));
    const g = new ExtensionDeviceGuard({ extensionDevice: { findUnique } } as any);
    await expect(g.canActivate(ctx('Device t1').ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(g.canActivate(ctx('Device t2').ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findUnique.mock.calls[0][0].where.tokenHash).toBe(sha256('t1'));
  });

  it('accepts a valid token, sets req.user and throttles lastSeenAt', async () => {
    const update = vi.fn(async () => ({}));
    const findUnique = vi.fn()
      .mockResolvedValueOnce(device())
      .mockResolvedValueOnce(device({ lastSeenAt: new Date() }));
    const g = new ExtensionDeviceGuard({ extensionDevice: { findUnique, update } } as any);
    const a = ctx('Device tok');
    expect(await g.canActivate(a.ctx)).toBe(true);
    expect(a.req.user).toMatchObject({ sub: 'u1' });
    expect(update).toHaveBeenCalledTimes(1);
    await g.canActivate(ctx('Device tok').ctx);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('ExtensionTasksService', () => {
  let prisma: any;
  let notifications: any;
  let svc: ExtensionTasksService;
  beforeEach(() => {
    notifications = { notify: vi.fn(async () => undefined) };
    prisma = {
      application: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
      applicationProfile: { findUnique: vi.fn(async () => ({ firstName: 'Ada', lastName: 'L', email: 'ada@x.io', phone: '123' })) },
      qAEntry: { findMany: vi.fn(async () => [{ question: 'Favorite language?', answer: 'TypeScript' }]) },
      inboxItem: { updateMany: vi.fn(async () => ({ count: 1 })) },
      applicationTimeline: { create: vi.fn(async () => ({})) },
      jobListing: { findUnique: vi.fn(async () => null), upsert: vi.fn(async ({ create }: any) => ({ id: 'j1', ...create })) },
      company: { findFirst: vi.fn(async () => null), create: vi.fn(async ({ data }: any) => ({ id: 'c1', ...data })) },
    };
    svc = new ExtensionTasksService(prisma, notifications);
  });

  it('tasks are scoped to the user and requires_extension', async () => {
    prisma.application.findMany.mockResolvedValue([
      { id: 'a1', matchScore: 90, inboxItems: [], job: { title: 'SWE', url: 'https://linkedin.com/jobs/1', platform: 'linkedin', description: '', companyId: 'c1', company: { name: 'Acme' } } },
    ]);
    const r = await svc.listTasks('u1');
    expect(prisma.application.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', status: 'needs_input', lastError: 'requires_extension', submitAttemptedAt: null });
    // No autopilot service wired: never auto-submittable.
    expect(r.tasks[0]).toEqual({
      applicationId: 'a1', jobTitle: 'SWE', company: 'Acme', url: 'https://linkedin.com/jobs/1', platform: 'linkedin',
      autoSubmit: { allowed: false, code: 'no_settings', reason: expect.any(String) },
    });
  });

  it('answers use the resolver (profile, Q&A, null, never signing)', async () => {
    const r = await svc.answers('u1', 'https://x.io/apply', [
      { key: 'fn', label: 'First name', fieldType: 'text', required: true },
      { key: 'q', label: 'Favorite language?', fieldType: 'text', required: false },
      { key: 'z', label: 'Describe a hard bug', fieldType: 'textarea', required: true },
      { key: 's', label: 'Electronic signature', fieldType: 'text', required: true },
    ]);
    expect(r.answers).toEqual([
      { key: 'fn', value: 'Ada', source: 'profile' },
      { key: 'q', value: 'TypeScript', source: 'qa' },
      { key: 'z', value: null, source: null },
      { key: 's', value: null, source: null },
    ]);
    expect(r.profile.email).toBe('ada@x.io');
  });

  it('submitted: atomic guarded write, timeline, inbox resolve, notify', async () => {
    prisma.application.findFirst.mockResolvedValue({ id: 'a1', status: 'needs_input', job: { title: 'SWE', company: { name: 'Acme' } } });
    prisma.application.updateMany.mockResolvedValue({ count: 1 });
    const r = await svc.reportResult('u1', 'a1', 'submitted', 'https://x.io/done');
    const call = prisma.application.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: 'a1', userId: 'u1', status: { in: ['needs_input', 'matched', 'queued'] } });
    expect(call.data).toMatchObject({ status: 'submitted', stateMachineState: 'submitted', lastError: null });
    expect(call.data.appliedAt).toBeInstanceOf(Date);
    expect(prisma.applicationTimeline.create.mock.calls[0][0].data.details).toContain('Submitted from your browser');
    expect(prisma.inboxItem.updateMany.mock.calls[0][0].where).toMatchObject({ applicationId: 'a1', kind: 'login', status: 'open' });
    expect(notifications.notify).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'applied' }));
    expect(r.status).toBe('submitted');
  });

  it('submitted is idempotent and never downgrades or rewrites a submitted row', async () => {
    prisma.application.findFirst.mockResolvedValue({ id: 'a1', status: 'interviewing', job: null });
    const r = await svc.reportResult('u1', 'a1', 'submitted');
    expect(r).toMatchObject({ ok: true, alreadySubmitted: true, status: 'interviewing' });
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('submitted race: lost the atomic write but row is already submitted -> idempotent', async () => {
    prisma.application.findFirst
      .mockResolvedValueOnce({ id: 'a1', status: 'needs_input', job: null })
      .mockResolvedValueOnce({ status: 'submitted' });
    prisma.application.updateMany.mockResolvedValue({ count: 0 });
    const r = await svc.reportResult('u1', 'a1', 'submitted');
    expect(r.alreadySubmitted).toBe(true);
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('submitted from a disallowed status (failed) conflicts', async () => {
    prisma.application.findFirst
      .mockResolvedValueOnce({ id: 'a1', status: 'failed', job: null })
      .mockResolvedValueOnce({ status: 'failed' });
    prisma.application.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.reportResult('u1', 'a1', 'submitted')).rejects.toBeInstanceOf(ConflictException);
  });

  it('other users applications are 404', async () => {
    prisma.application.findFirst.mockResolvedValue(null);
    await expect(svc.reportResult('u2', 'a1', 'submitted')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('abandoned leaves the application parked, adds a note', async () => {
    prisma.application.findFirst.mockResolvedValue({ id: 'a1', status: 'needs_input', job: null });
    await svc.reportResult('u1', 'a1', 'abandoned');
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
    expect(prisma.applicationTimeline.create).toHaveBeenCalledTimes(1);
  });

  it('save-job creates company, listing and a matched application', async () => {
    prisma.application.findUnique.mockResolvedValue(null);
    prisma.application.create.mockResolvedValue({ id: 'a9', status: 'matched' });
    const r = await svc.saveJob('u1', { url: 'https://acme.wd1.myworkdayjobs.com/en/job/1#x', title: 'Dev', company: 'Acme' });
    expect(prisma.company.create).toHaveBeenCalledWith({ data: { name: 'Acme' } });
    const create = prisma.jobListing.upsert.mock.calls[0][0].create;
    expect(create).toMatchObject({ platform: 'workday', title: 'Dev', url: 'https://acme.wd1.myworkdayjobs.com/en/job/1' });
    expect(prisma.application.create.mock.calls[0][0].data).toEqual({ userId: 'u1', jobId: 'j1', status: 'matched' });
    expect(r).toMatchObject({ applicationId: 'a9', created: true });
  });

  it('save-job reuses an existing application and blocks private URLs', async () => {
    prisma.jobListing.findUnique.mockResolvedValue({ id: 'j1', platform: 'custom', company: {} });
    prisma.application.findUnique.mockResolvedValue({ id: 'a1', status: 'submitted' });
    const r = await svc.saveJob('u1', { url: 'https://example.com/job' });
    expect(r).toMatchObject({ applicationId: 'a1', created: false });
    expect(prisma.application.create).not.toHaveBeenCalled();
    await expect(svc.saveJob('u1', { url: 'http://127.0.0.1/x' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('detectPlatform', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/1', 'linkedin'],
    ['https://x.myworkdayjobs.com/a', 'workday'],
    ['https://www.indeed.com/viewjob?jk=1', 'indeed'],
    ['https://boards.greenhouse.io/a/jobs/1', 'greenhouse'],
    ['https://jobs.lever.co/a/1', 'lever'],
    ['https://jobs.ashbyhq.com/a/1', 'ashby'],
    ['https://jobs.smartrecruiters.com/Acme/744000158320111', 'smartrecruiters'],
    ['https://apply.workable.com/acme/j/ABC123DEF4/', 'workable'],
    ['https://example.com/careers', 'custom'],
    ['notaurl', 'custom'],
  ])('%s -> %s', (u, p) => expect(detectPlatform(u)).toBe(p));
});
