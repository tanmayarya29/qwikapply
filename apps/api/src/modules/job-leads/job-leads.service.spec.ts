import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { JobLeadsService } from './job-leads.service';

const SITES = ['instahyre', 'naukri', 'foundit'];

function setup() {
  const prisma: any = {
    autopilotSettings: { findMany: vi.fn(async (): Promise<any[]> => []) },
    jobLead: { findMany: vi.fn(async (): Promise<any[]> => SITES.map((source) => ({ source }))), updateMany: vi.fn(async () => ({ count: 1 })), deleteMany: vi.fn(), createMany: vi.fn(async ({ data }: any) => ({ count: data.length })) },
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
    expect(data).toEqual([{ userId: 'u1', source: 'linkedin', title: 'SRE', company: 'Acme', location: 'Pune', url: 'https://www.linkedin.com/jobs/view/4012345678/', jobKey: 'https://www.linkedin.com/jobs/view/4012345678/', skills: [], emailedAt: now }]);
    expect(JSON.stringify(data)).not.toContain('SECRET');
  });
  it('reads further back once for a site it has no jobs from, and links to the email where the site allows no links', async () => {
    const { svc, prisma, gmail } = setup();
    prisma.gmailConfig.findMany.mockResolvedValue([{ userId: 'u1' }]);
    prisma.jobLead.findMany.mockResolvedValue([{ source: 'instahyre' }, { source: 'naukri' }]);
    const go = 'https://www.foundit.in/rio/autoLogin/seeker/SECRET?return_url=https%3A%2F%2Fwww.foundit.in%2Fjob%2F12345678';
    const mail = `<div><a href="${go}">SRE</a><p>Acme</p><p>Pune</p></div>`;
    gmail.htmlEmailsFrom.mockImplementation(async (_u: string, from: string[]) => (from.length === 1 ? [{ html: mail, date: now, messageId: '<a+b@mail.example>' }, { html: mail, date: now, messageId: null }] : []));
    await svc.runOnce(now);
    expect(gmail.htmlEmailsFrom.mock.calls.map(([, from, since]: any[]) => [from.includes('jobmessenger@monsterindia.com'), (now.getTime() - since.getTime()) / 86_400_000])).toEqual([[false, 2], [true, 15]]);
    const { data } = prisma.jobLead.createMany.mock.calls[0][0];
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ jobKey: 'foundit:12345678', url: 'https://mail.google.com/mail/#search/rfc822msgid%3Aa%2Bb%40mail.example' });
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
  it('says of each job whether the employer may sponsor a visa, jobs at home first', async () => {
    const { svc, prisma } = setup();
    const lead = (id: string, company: string, location: string | null) => ({ id, title: 'SRE', company, location });
    prisma.jobLead.findMany.mockResolvedValue([lead('nobody', 'Acme', 'Berlin, Germany'), lead('where', 'Acme', null), lead('listed', 'Bank', 'London, United Kingdom'), lead('home', 'Acme', 'Pune')]);
    prisma.applicationProfile = { findUnique: vi.fn(async () => ({ country: 'India' })) };
    prisma.jobPreference = { findUnique: vi.fn(async () => ({ abroadIfSponsored: false })) };
    prisma.company = { findMany: vi.fn(async () => [{ name: 'BANK', sponsorCountries: ['united kingdom'] }]) };
    const seen = async () => (await svc.listForUser('u1')).map((l) => [l.id, l.visa]);
    expect(await seen()).toEqual([['home', 'not_needed'], ['listed', 'may_sponsor'], ['nobody', 'unknown'], ['where', null]]);
    prisma.jobPreference.findUnique.mockResolvedValue({ abroadIfSponsored: true });
    expect(await seen()).toEqual([['home', 'not_needed'], ['listed', 'may_sponsor'], ['where', null]]);
  });
});
