import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AtsRegistry } from '../ats/ats.registry';
import { maySubmitOn, noToolsOn } from '../ats/apply-sites';
import { PageApplyService } from './page-apply.service';

const LEVER = 'https://jobs.lever.co/acme/11111111-2222-3333-4444-555555555555/apply?utm_source=x&lever-source=y';

function setup(o: { app?: object; count?: number; dryRun?: boolean; known?: string } = {}) {
  const prisma: any = {
    jobListing: { findFirst: vi.fn(async () => (o.known ? { url: o.known } : null)) },
    application: {
      findFirst: vi.fn(async () => ({ status: 'needs_input', ...o.app })),
      findFirstOrThrow: vi.fn(async () => ({ status: 'matched', submitAttemptedAt: null, ...o.app })),
      updateMany: vi.fn(async () => ({ count: o.count ?? 1 })),
    },
    applicationTimeline: { create: vi.fn(async () => ({})) },
  };
  const tasks: any = { saveJob: vi.fn(async () => ({ applicationId: 'a1' })), reportResult: vi.fn(async () => ({ ok: true })) };
  const svc = new PageApplyService(prisma, new AtsRegistry(), { get: vi.fn(async () => ({ dryRun: o.dryRun ?? false })) } as any, tasks);
  return { svc, prisma, tasks };
}

describe('measuring human checks', () => {
  it('keeps the timing of a check on the user’s own application only', async () => {
    const t = setup();
    await t.svc.check('u1', 'a1', { vendor: 'hcaptcha', state: 'closed', seconds: 12 });
    expect(t.prisma.applicationTimeline.create.mock.calls[0][0].data).toMatchObject({ status: 'CHECK', metadata: { via: 'chrome', vendor: 'hcaptcha', state: 'closed', seconds: 12 } });
    t.prisma.application.findFirst.mockResolvedValueOnce(null);
    await expect(t.svc.check('u2', 'a1', { vendor: 'other', state: 'shown', seconds: 0 })).rejects.toThrow('not found');
    expect(t.prisma.applicationTimeline.create).toHaveBeenCalledTimes(1);
  });
});

describe('where the extension may press Submit', () => {
  it('fills nothing on a site that rules out tools', () => {
    expect(noToolsOn('https://www.instahyre.com/job-1/')).toBe(true);
    expect(noToolsOn('https://www.naukri.com/job-listings-x')).toBe(true);
    expect(noToolsOn('https://www.foundit.in/job/x')).toBe(false);
    expect(noToolsOn('https://notinstahyre.com/')).toBe(false);
    expect(noToolsOn(LEVER)).toBe(false);
  });

  it('only on listed hosts over https, never look-alikes', () => {
    expect(maySubmitOn(LEVER)).toBe(true);
    for (const u of ['http://jobs.lever.co/a', 'https://jobs.lever.co.evil.com/a', 'https://my.greenhouse.io/x', 'https://www.indeed.com/x', 'https://careers.acme.com', 'https://constructor/x', 'nope']) {
      expect(maySubmitOn(u)).toBe(false);
    }
  });
});

describe('filling the form on a page', () => {
  it('uses the job we already have for this posting', async () => {
    const { svc, prisma, tasks } = setup({ known: 'https://jobs.lever.co/acme/known' });
    expect(await svc.start('u1', { url: LEVER, title: 'Engineer', company: 'Acme' })).toEqual({ applicationId: 'a1', maySubmit: true, fillOnlyReason: null });
    expect(prisma.jobListing.findFirst.mock.calls[0][0].where).toMatchObject({ platform: 'lever', externalId: '11111111-2222-3333-4444-555555555555' });
    expect(tasks.saveJob.mock.calls[0][1].url).toBe('https://jobs.lever.co/acme/known');
    // Our own servers must not send it as well.
    expect(prisma.application.updateMany.mock.calls[0][0].data).toEqual({ status: 'needs_input', lastError: 'requires_extension' });
  });
  it('otherwise saves the posting without the apply step or tracking', async () => {
    const { svc, tasks } = setup();
    await svc.start('u1', { url: LEVER });
    expect(tasks.saveJob.mock.calls[0][1].url).toBe('https://jobs.lever.co/acme/11111111-2222-3333-4444-555555555555');
  });
  it('only fills on other sites, and in dry run', async () => {
    expect(await setup().svc.start('u1', { url: 'https://careers.acme.com/apply/7' })).toMatchObject({ maySubmit: false, fillOnlyReason: expect.stringContaining('only fills') });
    expect(await setup({ dryRun: true }).svc.start('u1', { url: LEVER })).toMatchObject({ maySubmit: false, fillOnlyReason: expect.stringContaining('Dry run') });
  });
  it('refuses LinkedIn, jobs already applied to, attempts that may have gone out, and live runs', async () => {
    await expect(setup().svc.start('u1', { url: 'https://www.linkedin.com/jobs/view/4012345678/' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ app: { status: 'submitted' } }).svc.start('u1', { url: LEVER })).rejects.toBeInstanceOf(ConflictException);
    await expect(setup({ app: { submitAttemptedAt: new Date() } }).svc.start('u1', { url: LEVER })).rejects.toBeInstanceOf(ConflictException);
    await expect(setup({ count: 0 }).svc.start('u1', { url: LEVER })).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('submitting for the user', () => {
  it('claims the one attempt before the press, in one step', async () => {
    const { svc, prisma } = setup();
    await svc.claimSubmit('u1', 'a1', LEVER);
    expect(prisma.application.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'a1', userId: 'u1', submitAttemptedAt: null }, data: { submitAttemptedAt: expect.any(Date) } });
    await expect(setup({ count: 0 }).svc.claimSubmit('u1', 'a1', LEVER)).rejects.toBeInstanceOf(ConflictException);
  });
  it('is refused off the list even if the browser asks', async () => {
    const { svc, prisma } = setup();
    await expect(svc.claimSubmit('u1', 'a1', 'https://www.linkedin.com/jobs/view/1/')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ dryRun: true }).svc.claimSubmit('u1', 'a1', LEVER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
  });
  it('records sent, not sent and unsure differently', async () => {
    const { svc, prisma, tasks } = setup();
    await svc.report('u1', 'a1', { outcome: 'submitted', pageUrl: 'https://x.io/thanks' });
    expect(tasks.reportResult).toHaveBeenCalledWith('u1', 'a1', 'submitted', 'https://x.io/thanks');
    await svc.report('u1', 'a1', { outcome: 'not_sent' });
    expect(prisma.application.updateMany.mock.calls[0][0].data).toEqual({ submitAttemptedAt: null });
    await svc.report('u1', 'a1', { outcome: 'unconfirmed' });
    expect(prisma.application.updateMany.mock.calls[1][0].data).toEqual({ status: 'needs_input', lastError: 'submit_unconfirmed' });
  });
});
