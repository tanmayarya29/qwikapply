import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { JobLeadsService } from './job-leads.service';

function setup() {
  const prisma: any = {
    autopilotSettings: { findMany: vi.fn(async (): Promise<any[]> => []) },
    jobLead: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 1 })), deleteMany: vi.fn(), createMany: vi.fn(async ({ data }: any) => ({ count: data.length })) },
    gmailConfig: { findMany: vi.fn(async () => [{ userId: 'u1' }, { userId: 'u2' }]) },
  };
  const gmail: any = { htmlEmailsFrom: vi.fn(async () => []) };
  return { prisma, gmail, svc: new JobLeadsService(prisma, {} as any, gmail) };
}
const now = new Date('2026-12-24T10:00:00Z');
const html = '<p><a href="https://www.linkedin.com/comm/jobs/view/4012345678?otpToken=SECRET">SRE</a> <span>Acme · Pune</span></p>';

describe('JobLeadsService', () => {
  it('saves jobs for their own user, with no token from the email', async () => {
    const { svc, prisma, gmail } = setup();
    gmail.htmlEmailsFrom.mockImplementation(async (u: string) => (u === 'u1' ? [{ html, date: now }] : []));
    expect(await svc.runOnce(now)).toBe(1);
    const { data, skipDuplicates } = prisma.jobLead.createMany.mock.calls[0][0];
    expect(skipDuplicates).toBe(true);
    expect(data).toEqual([{ userId: 'u1', source: 'linkedin', title: 'SRE', company: 'Acme', location: 'Pune', url: 'https://www.linkedin.com/jobs/view/4012345678/', emailedAt: now }]);
    expect(JSON.stringify(data)).not.toContain('SECRET');
  });
  it('one broken mailbox does not stop the others', async () => {
    const { svc, gmail } = setup();
    gmail.htmlEmailsFrom.mockRejectedValueOnce(new Error('expired')).mockResolvedValueOnce([{ html, date: now }]);
    expect(await svc.runOnce(now)).toBe(1);
  });
  it('reads no mail for a user who paused the mail reader', async () => {
    const { svc, prisma, gmail } = setup();
    prisma.autopilotSettings.findMany.mockResolvedValue([{ userId: 'u1' }]);
    await svc.runOnce(now);
    expect(gmail.htmlEmailsFrom.mock.calls.map((c: any[]) => c[0])).toEqual(['u2']);
  });
  it('cannot dismiss another user’s job', async () => {
    const { svc, prisma } = setup();
    prisma.jobLead.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.dismiss('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.jobLead.updateMany.mock.calls[0][0].where).toEqual({ id: 'x', userId: 'u1' });
  });
});
