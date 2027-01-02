import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { connectionNote } from '../outreach/outreach-text';
import { DAILY, DAILY_SEARCHES, LinkedInReachService, peopleSearch } from './linkedin-reach.service';

const NOW = new Date('2026-12-24T10:00:00Z');
const MIN = 60_000;
const FACTS = { name: 'Tara Sen', jobTitle: 'Backend Engineer', company: 'Acme', jobUrl: 'https://jobs.example/1', sharedSkills: ['Go'], applied: true };
const PERSON = { applicationId: 'a1', profileUrl: 'https://www.linkedin.com/in/asha/', name: 'Asha Rao' };
const app = (id: string, company: string, location = 'Pune, India') => ({ id, job: { title: 'Backend Engineer', location, company: { name: company } } });

/** Rows as the few queries read them. */
function setup(o: { settings?: object; switchOn?: boolean; rows?: any[]; apps?: any[]; people?: any[]; draft?: string } = {}) {
  const settings = {
    timezone: 'UTC', linkedinApplyEnabled: true, linkedinConsentAt: NOW, linkedinReachAt: NOW, linkedinHoldUntil: null, paused: false, pausedAgents: [],
    activeHoursStart: 9, activeHoursEnd: 18, activeDays: [], excludeCompanies: ['BadCo'], ...o.settings,
  };
  const rows: any[] = (o.rows ?? []).map((r, i) => ({ id: `r${i}`, userId: 'u1', state: 'sent', kind: 'message', createdAt: new Date(NOW.getTime() - 60 * MIN), profileUrl: `https://www.linkedin.com/in/p${i}/`, application: { job: { company: { name: r.company ?? `Old ${i}` } } }, ...r }));
  const prisma: any = {
    autopilotSettings: { update: vi.fn(async () => ({})) },
    linkedInReach: {
      count: vi.fn(async ({ where: w }: any) => rows.filter((r) => (!w.kind || r.kind === w.kind) && w.state.in.includes(r.state) && r.createdAt >= w.createdAt.gte).length),
      findMany: vi.fn(async ({ where: w }: any) => rows.filter((r) => (!w.kind || r.kind === w.kind) && (!w.profileUrl || r.profileUrl))),
      findFirst: vi.fn(async ({ where: w }: any) => rows.find((r) => r.id === w.id) ?? null),
      create: vi.fn(async ({ data }: any) => {
        if (data.profileUrl && rows.some((r) => r.kind === data.kind && r.profileUrl === data.profileUrl)) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
        rows.push({ id: 'new', ...data });
        return { id: 'new' };
      }),
      updateMany: vi.fn(async ({ where: w, data }: any) => {
        const hit = rows.filter((r) => r.id === w.id && r.state === w.state);
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
    },
    linkedInConnection: { findMany: vi.fn(async ({ where: w }: any) => (o.people ?? []).filter((p) => w.companyKey.in.includes(p.companyKey) && !w.profileUrl.notIn.includes(p.profileUrl))) },
    application: { findMany: vi.fn(async () => o.apps ?? [app('a1', 'Acme')]), findFirst: vi.fn(async ({ where }: any) => (where.id === 'a1' ? { id: 'a1' } : null)) },
    outreachMessage: { findFirst: vi.fn(async () => (o.draft ? { text: o.draft } : null)), updateMany: vi.fn(async () => ({})) },
    connectionAsk: { upsert: vi.fn(async () => ({})) },
    applicationTimeline: { create: vi.fn(async () => ({})) },
    $executeRaw: vi.fn(async () => 0),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  const audit = { record: vi.fn(async () => undefined) };
  const easy = { getSwitch: vi.fn(async () => ({ enabled: o.switchOn ?? true })) };
  const outreach = { factsFor: vi.fn(async () => FACTS) };
  const svc = new LinkedInReachService(prisma, { get: vi.fn(async () => settings) } as any, easy as any, outreach as any, audit as any);
  return { svc, prisma, rows, audit };
}

describe('the switch', () => {
  it('needs its warning accepted, and Easy Apply on', async () => {
    const { svc, prisma, audit } = setup();
    await expect(svc.setEnabled('u1', true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ settings: { linkedinApplyEnabled: false } }).svc.setEnabled('u1', true, true)).rejects.toBeInstanceOf(BadRequestException);
    await svc.setEnabled('u1', true, true);
    expect(prisma.autopilotSettings.update.mock.calls[0][0].data).toEqual({ linkedinReachAt: expect.any(Date) });
    await svc.setEnabled('u1', false);
    expect(prisma.autopilotSettings.update.mock.calls[1][0].data).toEqual({ linkedinReachAt: null });
    expect(audit.record).toHaveBeenCalledTimes(2);
  });
});

describe('what comes next', () => {
  it('looks in one search for people the user knows, and for others to connect with', async () => {
    const task = await setup().svc.next('u1', NOW);
    expect(task).toEqual({ kind: 'message', applicationId: 'a1', company: 'Acme', searchUrl: peopleSearch('Acme', 'any'), skip: [], orRequest: { skip: [] } });
    expect(new URL(task!.searchUrl).searchParams.get('network')).toBe('["F","S"]');
  });
  it('goes straight to someone in the user’s connections file, once', async () => {
    const people = [{ name: 'Asha Rao', profileUrl: 'https://www.linkedin.com/in/asha', companyKey: 'beta' }];
    const apps = [app('a1', 'Acme'), app('a2', 'Beta Inc.')];
    expect(await setup({ apps, people }).svc.next('u1', NOW)).toEqual({ kind: 'message', applicationId: 'a2', company: 'Beta Inc.', searchUrl: PERSON.profileUrl, skip: [], person: { name: 'Asha Rao', profileUrl: PERSON.profileUrl } });
    const asked = await setup({ apps, people, rows: [{ company: 'Beta', profileUrl: PERSON.profileUrl }] }).svc.next('u1', NOW);
    expect(asked).toMatchObject({ applicationId: 'a1' });
    expect(asked!.person).toBeUndefined();
    const two = [...people, { name: 'Ravi Kay', profileUrl: 'https://www.linkedin.com/in/ravi', companyKey: 'beta' }];
    expect(await setup({ apps, people: two, rows: [{ company: 'Beta', profileUrl: PERSON.profileUrl }] }).svc.next('u1', NOW)).toMatchObject({ applicationId: 'a2', person: { name: 'Ravi Kay' } });
  });
  it('gives every company one person before any gets a second', async () => {
    const apps = [app('a1', 'Acme'), app('a2', 'Beta')];
    expect(await setup({ apps, rows: [{ company: 'Acme' }] }).svc.next('u1', NOW)).toMatchObject({ applicationId: 'a2' });
    expect(await setup({ apps, rows: [{ company: 'Acme' }, { company: 'Beta', kind: 'any', state: 'none', profileUrl: null }] }).svc.next('u1', NOW)).toMatchObject({ applicationId: 'a1' });
  });
  it.each([
    ['it is off', { settings: { linkedinReachAt: null } }],
    ['Easy Apply is off', { settings: { linkedinApplyEnabled: false } }],
    ['autopilot is paused', { settings: { paused: true } }],
    ['the LinkedIn agent is paused', { settings: { pausedAgents: ['linkedin'] } }],
    ['LinkedIn showed a check', { settings: { linkedinHoldUntil: new Date(NOW.getTime() + MIN) } }],
    ['it is outside the user’s hours', { settings: { activeHoursStart: 12 } }],
    ['it is stopped for everyone', { switchOn: false }],
    ['someone was written to a moment ago', { rows: [{ createdAt: new Date(NOW.getTime() - 5 * MIN) }] }],
    ['both limits are reached', { rows: [...Array(DAILY.message).fill({}), ...Array(DAILY.request).fill({ kind: 'request' })] }],
    ['the searches of the day are used up', { rows: Array(DAILY_SEARCHES).fill({ state: 'none', profileUrl: null }) }],
    ['only excluded companies and strict countries are left', { apps: [app('a1', 'BadCo'), app('a2', 'Beta', 'Berlin, Germany')] }],
  ])('nothing when %s', async (_n, o) => expect(await setup(o).svc.next('u1', NOW)).toBeNull());
  it('searches for the company by its exact name', () => {
    expect(new URL(peopleSearch('Acmé, Inc.', 'request')).searchParams.get('keywords')).toBe('"acme"');
  });
  it('goes on to requests at the message limit, and to the next company after two people or an empty search', async () => {
    expect(await setup({ rows: Array(DAILY.message).fill({}) }).svc.next('u1', NOW)).toMatchObject({ kind: 'request' });
    const apps = [app('a1', 'Acme Inc.'), app('a2', 'Beta'), app('a3', 'Gamma')];
    const rows = [
      { company: 'Acme' },
      { company: 'Acme' },
      { company: 'Acme', kind: 'request', state: 'none', profileUrl: null },
      { company: 'Beta', state: 'none', profileUrl: null },
      { company: 'Beta', kind: 'request', state: 'none', profileUrl: null },
    ];
    const task = await setup({ apps, rows }).svc.next('u1', NOW);
    expect(task).toMatchObject({ kind: 'message', applicationId: 'a3', skip: ['https://www.linkedin.com/in/p0/', 'https://www.linkedin.com/in/p1/'] });
  });
  it('interleaves requests and messages per company so empty 1st-degree searches do not starve requests', async () => {
    const apps = [app('a1', 'Acme'), app('a2', 'Beta')];
    const rows = [{ company: 'Acme', kind: 'message', state: 'none', profileUrl: null }];
    const task = await setup({ apps, rows }).svc.next('u1', NOW);
    expect(task).toMatchObject({ kind: 'request', applicationId: 'a1', company: 'Acme' });
  });
});

describe('writing to one person', () => {
  it('takes the attempt once, with a text that has the job link', async () => {
    const { svc, rows } = setup();
    const { text } = await svc.claim('u1', { kind: 'message', ...PERSON }, NOW);
    expect(text).toMatch(/^Hi Asha,[\s\S]*https:\/\/jobs\.example\/1/);
    expect(rows).toMatchObject([{ state: 'sending', name: 'Asha Rao' }]);
    await expect(svc.claim('u1', { kind: 'message', ...PERSON }, new Date(NOW.getTime() + 60 * MIN))).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.claim('u1', { kind: 'message', ...PERSON, profileUrl: 'https://www.linkedin.com/in/b/' }, NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('uses a note that the user rewrote', async () => {
    expect((await setup({ draft: 'My own words' }).svc.claim('u1', { kind: 'request', ...PERSON }, NOW)).text).toBe('My own words');
    expect((await setup({ draft: connectionNote({ ...FACTS, applied: false }) }).svc.claim('u1', { kind: 'request', ...PERSON }, NOW)).text).toBe(connectionNote(FACTS));
  });
  it('records what was sent, and nothing more when it was not', async () => {
    const a = setup();
    const { id } = await a.svc.claim('u1', { kind: 'message', ...PERSON }, NOW);
    await a.svc.report('u1', id, { outcome: 'sent' }, NOW);
    await a.svc.report('u1', id, { outcome: 'sent' }, NOW);
    expect(a.prisma.applicationTimeline.create).toHaveBeenCalledTimes(1);
    expect(a.prisma.connectionAsk.upsert).toHaveBeenCalledTimes(1);
    expect(a.prisma.outreachMessage.updateMany.mock.calls[0][0].where).toMatchObject({ applicationId: 'a1', kind: 'referral', status: 'draft' });
    const b = setup();
    await b.svc.report('u1', (await b.svc.claim('u1', { kind: 'request', ...PERSON }, NOW)).id, { outcome: 'skipped' }, NOW);
    expect(b.rows[0].state).toBe('skipped');
    expect(b.prisma.applicationTimeline.create).not.toHaveBeenCalled();
    await expect(b.svc.report('u1', 'nope', { outcome: 'sent' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(b.svc.none('u1', { kind: 'request', applicationId: 'other' })).rejects.toBeInstanceOf(NotFoundException);
  });
});
