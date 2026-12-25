import { describe, expect, it, vi } from 'vitest';
import { AtsHttpError } from '../ats/ats-http';
import { boardTokens, CompanyBoardsService } from './company-boards.service';

const now = new Date('2026-12-25T10:00:00Z');
const lead = (o = {}) => ({ userId: 'u1', title: 'Backend Engineer', company: 'Acme Labs Pvt Ltd', location: 'Bangalore', ...o });

function setup(leads: any[], boards: Record<string, { title: string; location?: string }[]> = {}, known: string[] = []) {
  const kept = new Map<string, string>();
  const listJobs = vi.fn(async (id: string, token: string) => {
    const jobs = boards[`${id}/${token}`];
    if (!jobs) throw new AtsHttpError(404, 'x');
    return jobs;
  });
  const prisma: any = {
    jobLead: { findMany: vi.fn(async () => leads) },
    company: { findMany: vi.fn(async () => known.map((name) => ({ name }))), upsert: vi.fn(async () => ({ id: 'c1' })) },
    autopilotSettings: { findMany: vi.fn(async (): Promise<any[]> => []) },
  };
  const ephemeral: any = { get: vi.fn(async (k: string) => kept.get(k) ?? null), set: vi.fn(async (k: string, v: string) => void kept.set(k, v)) };
  const ats: any = { all: () => ['greenhouse', 'lever'].map((id) => ({ id, listJobs: (t: string) => listJobs(id, t) })) };
  const discovery: any = { syncAndMatch: vi.fn(async () => ({ fetched: 1 })) };
  const svc = new CompanyBoardsService(prisma, ephemeral, ats, discovery);
  svc.sleep = async () => undefined;
  return { svc, prisma, discovery, listJobs };
}

describe('CompanyBoardsService', () => {
  it('adds a board that lists the emailed role in the emailed city, for everyone who got the email', async () => {
    const { svc, prisma, discovery } = setup([lead(), lead({ userId: 'u2' })], { 'lever/acme-labs': [{ title: 'Backend Engineer', location: 'Bengaluru, India' }] });
    expect(await svc.runOnce(now)).toBe(1);
    expect(prisma.company.upsert.mock.calls[0][0].create).toEqual({ name: 'Acme Labs Pvt Ltd', careerPageUrl: 'https://jobs.lever.co/acme-labs', atsProvider: 'lever', atsBoardToken: 'acme-labs' });
    expect(discovery.syncAndMatch).toHaveBeenCalledWith('c1', ['u1', 'u2']);
  });

  it.each([
    ['another city', [{ title: 'Backend Engineer', location: 'Seattle, WA' }]],
    ['another role', [{ title: 'Banquet Server', location: 'Bangalore' }]],
    ['no city', [{ title: 'Backend Engineer' }]],
  ])('takes a board of the same name for another company when it only has %s, and does not look again', async (_, jobs) => {
    const { svc, prisma, listJobs } = setup([lead()], { 'greenhouse/acmelabs': jobs });
    expect(await svc.runOnce(now)).toBe(0);
    const calls = listJobs.mock.calls.length;
    await svc.runOnce(now);
    expect(listJobs.mock.calls.length).toBe(calls);
    expect(prisma.company.upsert).not.toHaveBeenCalled();
  });

  it('looks for nothing it cannot be sure of, already has, or was told to leave', async () => {
    const { svc, prisma, listJobs } = setup([lead({ company: 'Acme La...' }), lead({ company: 'Known Inc' }), lead({ location: 'India' }), lead({ userId: 'paused' })], {}, ['Known']);
    prisma.autopilotSettings.findMany.mockResolvedValue([{ userId: 'paused' }]);
    await svc.runOnce(now);
    expect(listJobs).not.toHaveBeenCalled();
  });

  it('looks again next hour when a service or the first read failed', async () => {
    const down = setup([lead()]);
    down.listJobs.mockRejectedValueOnce(new AtsHttpError(503, 'x'));
    await down.svc.runOnce(now);
    const calls = down.listJobs.mock.calls.length;
    await down.svc.runOnce(now);
    expect(down.listJobs.mock.calls.length).toBeGreaterThan(calls);

    const { svc, discovery } = setup([lead()], { 'lever/acmelabs': [{ title: 'Backend Engineer', location: 'Bangalore' }] });
    discovery.syncAndMatch.mockRejectedValueOnce(new Error('down'));
    expect(await svc.runOnce(now)).toBe(0);
    expect(await svc.runOnce(now)).toBe(1);
  });

  it('makes safe addresses only', () => {
    expect(boardTokens('Acme Labs Pvt. Ltd.')).toEqual(expect.arrayContaining(['acmelabs', 'acme-labs']));
    expect(boardTokens('मेरा')).toEqual([]);
    expect(boardTokens('EY')).toEqual([]);
  });
});
