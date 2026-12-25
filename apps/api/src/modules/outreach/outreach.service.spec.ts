import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { flattenSkills, OutreachService } from './outreach.service';
import { CONNECTION_LIMIT, connectionNote, fitMessage, type OutreachFacts, referralMessage, sharedSkills } from './outreach-text';

const F = (o: Partial<OutreachFacts> = {}): OutreachFacts => ({
  name: 'Asha Rao', jobTitle: 'Backend Engineer', company: 'Acme', jobUrl: 'https://example.com/job', sharedSkills: ['Go', 'Kafka'], applied: false, ...o,
});

describe('outreach text', () => {
  it('names only skills that are on the resume and in the posting, as whole words', () => {
    expect(sharedSkills(['Java', 'Go', 'C', 'Kafka', 'kafka', 'C++'], 'We use JavaScript, Kafka, C++ and Go.')).toEqual(['Go', 'Kafka', 'C++']);
  });
  it('leaves out soft skills and ordinary words that only look like a technology', () => {
    expect(sharedSkills(['Teamwork', 'Leadership', 'REST', 'React', 'Kafka'], 'Leadership and teamwork with the rest of us. You react to incidents. kafka.')).toEqual(['Kafka']);
    expect(sharedSkills(['REST', 'React'], 'React and REST APIs')).toEqual(['REST', 'React']);
  });
  it('a message to the hiring team claims a fit only with skills to show', () => {
    expect(fitMessage(F({ fromPost: true }))).toContain('I saw your post about the Backend Engineer role at Acme. I think I could be a good fit: I work with Go and Kafka, which the post mentions.');
    expect(fitMessage(F({ sharedSkills: [] }))).not.toMatch(/good fit/);
  });
  it('a connection note always fits the limit', () => {
    expect(connectionNote(F())).toBe('Hi, I’m interested in the Backend Engineer role at Acme. I work with Go and Kafka. Would love to connect and hear about the team. Asha');
    for (const f of [F({ jobTitle: 'x'.repeat(120) }), F({ company: 'y'.repeat(300) }), F({ sharedSkills: ['z'.repeat(150)] })]) {
      expect(connectionNote(f).length).toBeLessThanOrEqual(CONNECTION_LIMIT);
    }
  });
  it('a referral request says whether the user has applied and links the role', () => {
    expect(referralMessage(F({ applied: true }))).toContain('I’ve applied for the Backend Engineer role at Acme');
    const m = referralMessage(F({ name: null, sharedSkills: [] }));
    expect(m).toContain('I’m planning to apply');
    expect(m).toContain('https://example.com/job');
    expect(m).not.toMatch(/My experience|null|undefined/);
  });
  it('reads skills stored as a list or grouped', () => {
    expect(flattenSkills({ languages: ['Go'], tools: ['Kafka'] })).toEqual(['Go', 'Kafka']);
    expect(flattenSkills(['Go', 3, null])).toEqual(['Go']);
    expect(flattenSkills(undefined)).toEqual([]);
  });
});

const job = { title: 'Backend Engineer', url: 'https://example.com/job', platform: 'greenhouse', description: 'Go and Kafka', company: { name: 'Acme' } };
function setup(o: { row?: any; app?: any; apps?: any[] } = {}) {
  const withJob = (r: any) => ({ ...r, application: { status: 'matched', matchScore: 80, matchReason: null, job } });
  const prisma: any = {
    autopilotSettings: { findMany: vi.fn(async (): Promise<any[]> => []) },
    application: { findFirst: vi.fn(async () => o.app ?? null), findMany: vi.fn(async () => o.apps ?? []) },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Go'] } })), findMany: vi.fn(async () => [{ userId: 'u1' }]) },
    linkedInConnection: { findMany: vi.fn(async (): Promise<any[]> => []) },
    user: { findUnique: vi.fn(async () => ({ name: 'Asha Rao' })) },
    outreachMessage: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      updateMany: vi.fn(async () => ({ count: 1 })),
      findFirst: vi.fn(async () => o.row ?? null),
      upsert: vi.fn(async ({ create }: any) => withJob({ id: 'o1', status: 'draft', ...create })),
      update: vi.fn(async ({ data }: any) => withJob({ ...o.row, ...data })),
      createMany: vi.fn(async ({ data }: any) => ({ count: data.length })),
    },
  };
  return { prisma, svc: new OutreachService(prisma, {} as any) };
}

describe('OutreachService', () => {
  it('drafts once and never overwrites the user’s edits', async () => {
    const { svc, prisma } = setup({ app: { id: 'a1', status: 'submitted', job } });
    const d = await svc.create('u1', 'a1', 'referral');
    expect(d).toMatchObject({ kind: 'referral', status: 'draft', job: { company: 'Acme' } });
    expect(d.text).toContain('I’ve applied');
    expect(prisma.outreachMessage.upsert.mock.calls[0][0].update).toEqual({});
  });
  it("404s for another user's application or message", async () => {
    const { svc } = setup();
    await expect(svc.create('u1', 'x', 'referral')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.update('u1', 'x', { status: 'sent' })).rejects.toBeInstanceOf(NotFoundException);
  });
  it('marking as sent dates it and adds one line to the application history', async () => {
    const { svc, prisma } = setup({ row: { id: 'o1', applicationId: 'a1', kind: 'connection', status: 'draft', sentAt: null, text: 'x' } });
    expect((await svc.update('u1', 'o1', { status: 'sent' })).sentAt).toBeInstanceOf(Date);
    expect(prisma.applicationTimeline.create).toHaveBeenCalledTimes(1);
    const again = setup({ row: { id: 'o1', applicationId: 'a1', kind: 'connection', status: 'sent', sentAt: new Date(), text: 'x' } });
    await again.svc.update('u1', 'o1', { status: 'sent' });
    expect(again.prisma.applicationTimeline.create).not.toHaveBeenCalled();
  });
  it('keeps a connection note within the limit when edited', async () => {
    const { svc } = setup({ row: { id: 'o1', applicationId: 'a1', kind: 'connection', status: 'draft', sentAt: null, text: 'x' } });
    await expect(svc.update('u1', 'o1', { text: 'x'.repeat(CONNECTION_LIMIT + 1) })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('the daily job writes every kind for each new application, for that user only', async () => {
    const { svc, prisma } = setup({ apps: [{ id: 'a1', status: 'matched', job }, { id: 'a2', status: 'submitted', job: { ...job, company: { name: 'Globex' } } }] });
    expect(await svc.runDaily(new Date())).toBe(6);
    expect(prisma.application.findMany.mock.calls[0][0].where).toMatchObject({ userId: 'u1', outreach: { none: {} } });
    expect(prisma.outreachMessage.createMany.mock.calls[0][0].data.every((d: any) => d.userId === 'u1')).toBe(true);
    prisma.autopilotSettings.findMany.mockResolvedValue([{ userId: 'u1' }]); // paused the LinkedIn agent
    expect(await svc.runDaily(new Date())).toBe(0);
  });
  it('starts with companies where the user knows someone, five jobs a day', async () => {
    const at = (id: string, name: string) => ({ id, status: 'matched', job: { ...job, company: { name } } });
    const { svc, prisma } = setup({ apps: [...['A1', 'B2', 'C3', 'D4', 'E5'].map((n) => at(n, `${n} Inc`)), at('F6', 'Fernhill Ltd')] });
    prisma.linkedInConnection.findMany.mockResolvedValue([{ companyKey: 'fernhill' }]);
    await svc.runDaily(new Date());
    const ids = [...new Set(prisma.outreachMessage.createMany.mock.calls[0][0].data.map((d: any) => d.applicationId))];
    expect(ids).toEqual(['F6', 'A1', 'B2', 'C3', 'D4']);
  });
  it('writes about one job per company, and not again to a company it wrote about lately', async () => {
    const at = (id: string, name: string) => ({ id, status: 'matched', job: { ...job, company: { name } } });
    const { svc, prisma } = setup({ apps: [at('a1', 'Acme'), at('a2', 'Acme Inc'), at('g1', 'Globex')] });
    prisma.outreachMessage.findMany.mockResolvedValue([{ application: { job: { company: { name: 'Globex' } } } }]);
    await svc.runDaily(new Date());
    expect([...new Set(prisma.outreachMessage.createMany.mock.calls[0][0].data.map((d: any) => d.applicationId))]).toEqual(['a1']);
  });
  it('a draft says “I’ve applied” once the user has, unless they changed it', async () => {
    const { svc, prisma } = setup();
    const f = F({ sharedSkills: ['Go'], jobUrl: job.url });
    const row = (id: string, text: string) => ({ id, kind: 'referral', status: 'draft', text, application: { status: 'submitted', matchScore: 90, matchReason: null, job } });
    prisma.outreachMessage.findMany.mockResolvedValue([row('o1', referralMessage(f)), row('o2', 'My own words')]);
    const out = await svc.list('u1');
    expect(out[0].text).toBe(referralMessage({ ...f, applied: true }));
    expect(out[1].text).toBe('My own words');
    expect(prisma.outreachMessage.updateMany).toHaveBeenCalledTimes(1);
  });
});
