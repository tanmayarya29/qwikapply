import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AtsHttpError } from '../ats/ats-http';
import { ALL_BOARDS } from './boards';
import { DiscoveryService } from './discovery.service';

vi.mock('../../common/security/url-guard', () => ({
  assertPublicHttpUrl: vi.fn(async (raw: string) => {
    const u = new URL(raw);
    if (/^(127\.|localhost|10\.|169\.254\.)/.test(u.hostname)) throw new BadRequestException('URL must not point to a private address');
    return u;
  }),
}));

function adapter(id: string, token: string | null, jobs: any[] = []) {
  return {
    id,
    parseUrl: vi.fn().mockReturnValue(token ? { boardToken: token } : null),
    listJobs: vi.fn().mockResolvedValue(jobs),
  };
}

function setup(ats: any = null) {
  const prisma: any = {
    company: {
      upsert: vi.fn().mockResolvedValue({ id: 'co1', careerPageUrl: 'u', atsProvider: 'greenhouse' }),
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'co2', careerPageUrl: 'u', atsProvider: null }),
      update: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    careerMonitor: {
      upsert: vi.fn().mockImplementation(async (a: any) => ({ id: 'm1', ...a.create })),
      findFirst: vi.fn().mockResolvedValue({ id: 'm1' }),
      findMany: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    jobListing: {
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
  };
  const registry: any = {
    forUrl: vi.fn().mockReturnValue(ats),
    get: vi.fn().mockReturnValue(ats),
    all: vi.fn().mockReturnValue(ats ? [ats] : []),
  };
  const matching: any = { matchForUsers: vi.fn().mockResolvedValue([]) };
  const ephemeral: any = { acquireLock: vi.fn().mockResolvedValue(true) };
  const svc = new DiscoveryService(prisma, registry, matching, ephemeral);
  svc.sleep = async () => undefined;
  return { svc, prisma, registry, matching, ephemeral };
}

describe('DiscoveryService.follow', () => {
  it('upserts the company by ATS board and the monitor for an ATS URL', async () => {
    const gh = adapter('greenhouse', 'acme-corp');
    const { svc, prisma } = setup(gh);
    vi.spyOn(svc, 'syncAndMatch').mockResolvedValue(null);
    await svc.follow('u1', { careersUrl: 'boards.greenhouse.io/acme-corp', keywords: [' backend ', ''] });
    const up = prisma.company.upsert.mock.calls[0][0];
    expect(up.where).toEqual({ atsProvider_atsBoardToken: { atsProvider: 'greenhouse', atsBoardToken: 'acme-corp' } });
    expect(up.create.name).toBe('Acme Corp');
    const mon = prisma.careerMonitor.upsert.mock.calls[0][0];
    expect(mon.where).toEqual({ userId_companyId: { userId: 'u1', companyId: 'co1' } });
    expect(mon.create.keywords).toEqual(['backend']);
    expect(mon.create.careerUrl).toBe('https://boards.greenhouse.io/acme-corp');
    expect(svc.syncAndMatch).toHaveBeenCalledWith('co1', ['u1']);
  });

  it('uses the provided companyName when creating', async () => {
    const { svc, prisma } = setup(adapter('lever', 'foo'));
    vi.spyOn(svc, 'syncAndMatch').mockResolvedValue(null);
    await svc.follow('u1', { careersUrl: 'https://jobs.lever.co/foo', companyName: 'Foo Inc' });
    expect(prisma.company.upsert.mock.calls[0][0].create.name).toBe('Foo Inc');
  });

  it('creates a non-ATS company by domain with no atsProvider and does not sync', async () => {
    const { svc, prisma } = setup(null);
    const spy = vi.spyOn(svc, 'syncAndMatch');
    await svc.follow('u1', { careersUrl: 'https://www.example.com/careers' });
    expect(prisma.company.upsert).not.toHaveBeenCalled();
    const created = prisma.company.create.mock.calls[0][0].data;
    expect(created.domain).toBe('example.com');
    expect(created.atsProvider).toBeUndefined();
    expect(prisma.careerMonitor.upsert).toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects private URLs before touching the database', async () => {
    const { svc, prisma } = setup(null);
    await expect(svc.follow('u1', { careersUrl: 'http://169.254.169.254/latest' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.follow('u1', { careersUrl: 'http://localhost:3000' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.company.create).not.toHaveBeenCalled();
    expect(prisma.careerMonitor.upsert).not.toHaveBeenCalled();
  });

  it('requires careersUrl or companyId, and 404s an unknown companyId', async () => {
    const { svc, prisma } = setup(null);
    await expect(svc.follow('u1', {})).rejects.toBeInstanceOf(BadRequestException);
    prisma.company.findUnique.mockResolvedValue(null);
    await expect(svc.follow('u1', { companyId: 'nope' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('unfollow deletes only own monitors', async () => {
    const { svc, prisma } = setup(null);
    prisma.careerMonitor.findFirst.mockResolvedValue(null);
    await expect(svc.unfollow('u1', 'm9')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.careerMonitor.findFirst).toHaveBeenCalledWith({ where: { id: 'm9', userId: 'u1' }, select: { id: true } });
    expect(prisma.careerMonitor.delete).not.toHaveBeenCalled();
  });
});

describe('DiscoveryService.syncCompany', () => {
  const company = { id: 'co1', name: 'Acme', atsProvider: 'greenhouse', atsBoardToken: 'acme' };
  const jobs = [
    { ats: 'greenhouse', boardToken: 'acme', externalId: '1', title: 'Eng', url: 'https://x/1', location: 'Remote', salary: 'USD 1 to 2', descriptionText: 'Plain text', postedAt: new Date('2026-01-01') },
    { ats: 'greenhouse', boardToken: 'acme', externalId: '2', title: 'PM', url: 'https://x/2', descriptionHtml: '<p>Hello&nbsp;<b>world</b></p><p>Second</p>' },
  ];

  it('upserts listings by url, and closes missing ones only on their second sync without them (same platform only)', async () => {
    const gh = adapter('greenhouse', 'acme', jobs);
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue(company);
    const res = await svc.syncCompany('co1');
    expect(gh.listJobs).toHaveBeenCalledWith('acme');
    expect(res).toEqual({ fetched: 2, upserted: 2, deactivated: 2 });
    const first = prisma.jobListing.upsert.mock.calls[0][0];
    expect(first.where).toEqual({ url: 'https://x/1' });
    expect(first.create).toMatchObject({ companyId: 'co1', platform: 'greenhouse', externalId: '1', description: 'Plain text', salary: 'USD 1 to 2', isActive: true });
    const second = prisma.jobListing.upsert.mock.calls[1][0];
    expect(second.create.description).toBe('Hello world\nSecond');
    // A range the company took down goes away here too.
    expect(second.update).toMatchObject({ isActive: true, missedSyncs: 0, salary: null });
    const missing = { companyId: 'co1', platform: 'greenhouse', isActive: true, url: { notIn: ['https://x/1', 'https://x/2'] } };
    // Close first, then count this miss, so one sync can never do both to the same job.
    expect(prisma.jobListing.updateMany.mock.calls.map((c: any[]) => c[0])).toEqual([
      { where: { ...missing, missedSyncs: { gte: 1 } }, data: { isActive: false } },
      { where: missing, data: { missedSyncs: { increment: 1 } } },
    ]);
  });

  it('stores only software roles for a company nobody follows, without treating the rest as missing', async () => {
    const gh = adapter('greenhouse', 'acme', [{ ...jobs[0], title: 'Backend Engineer', postedAt: new Date() }, { ...jobs[1], title: 'Account Executive' }]);
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue(company);
    prisma.careerMonitor.findFirst.mockResolvedValue(null);
    expect(await svc.syncCompany('co1')).toMatchObject({ fetched: 2, upserted: 1 });
    expect(prisma.jobListing.updateMany.mock.calls[0][0].where.url).toEqual({ notIn: ['https://x/1', 'https://x/2'] });
  });

  it('closes nothing when the board comes back empty', async () => {
    const gh = adapter('greenhouse', 'acme', []);
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue(company);
    expect(await svc.syncCompany('co1')).toEqual({ fetched: 0, upserted: 0, deactivated: 0 });
    expect(prisma.jobListing.updateMany).not.toHaveBeenCalled();
  });

  it('does not deactivate anything when the board fetch fails', async () => {
    const gh = adapter('greenhouse', 'acme');
    gh.listJobs.mockRejectedValue(new Error('503'));
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue(company);
    await expect(svc.syncCompany('co1')).rejects.toThrow('503');
    expect(prisma.jobListing.updateMany).not.toHaveBeenCalled();
  });

  it('closes the jobs of a board that has been gone for over a day, and not one that is only briefly missing', async () => {
    const gh = adapter('greenhouse', 'acme');
    gh.listJobs.mockRejectedValue(new AtsHttpError(404, 'https://x'));
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue({ ...company, lastScrapedAt: new Date() });
    await expect(svc.syncCompany('co1')).rejects.toThrow('404');
    expect(prisma.jobListing.updateMany).not.toHaveBeenCalled();
    prisma.company.findUnique.mockResolvedValue({ ...company, lastScrapedAt: new Date(Date.now() - 3 * 86_400_000) });
    await expect(svc.syncCompany('co1')).rejects.toThrow('404');
    expect(prisma.jobListing.updateMany).toHaveBeenCalledWith({ where: { companyId: 'co1', isActive: true }, data: { isActive: false } });
  });

  it('leaves out old posts of a company nobody follows, and does not count them as missing', async () => {
    const gh = adapter('greenhouse', 'acme', [{ ...jobs[0], title: 'Backend Engineer', postedAt: new Date(Date.now() - 200 * 86_400_000) }, { ...jobs[1], title: 'Frontend Engineer', postedAt: new Date() }]);
    const { svc, prisma } = setup(gh);
    prisma.company.findUnique.mockResolvedValue(company);
    prisma.careerMonitor.findFirst.mockResolvedValue(null);
    expect(await svc.syncCompany('co1')).toMatchObject({ fetched: 2, upserted: 1 });
    expect(prisma.jobListing.updateMany.mock.calls[0][0].where.url).toEqual({ notIn: ['https://x/1', 'https://x/2'] });
  });

  it('returns null for non-ATS companies', async () => {
    const { svc, prisma } = setup(null);
    prisma.company.findUnique.mockResolvedValue({ ...company, atsProvider: null, atsBoardToken: null });
    expect(await svc.syncCompany('co1')).toBeNull();
  });
});

describe('DiscoveryService.runScheduledSync', () => {
  it('isolates per-company errors and matches only users of successfully synced companies', async () => {
    const { svc, prisma, matching } = setup(null);
    prisma.company.findMany.mockResolvedValue([
      { id: 'a', name: 'A', careerMonitors: [{ userId: 'u1' }] },
      { id: 'b', name: 'B', careerMonitors: [{ userId: 'u2' }] },
    ]);
    vi.spyOn(svc, 'syncCompany').mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ fetched: 1, upserted: 1, deactivated: 0 });
    await svc.runScheduledSync();
    expect(matching.matchForUsers).toHaveBeenCalledWith(['u2']);
    expect(prisma.company.findMany.mock.calls[0][0].where.OR[0]).toEqual({ careerMonitors: { some: { isActive: true } } });
    expect(prisma.company.createMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true });
  });

  it('reads each board service in its own lane, so a slow one does not hold up the rest', async () => {
    const { svc, prisma } = setup(null);
    prisma.company.findMany.mockResolvedValue([
      { id: 'g1', name: 'G1', atsProvider: 'greenhouse', careerMonitors: [] },
      { id: 'g2', name: 'G2', atsProvider: 'greenhouse', careerMonitors: [] },
      { id: 'a1', name: 'A1', atsProvider: 'ashby', careerMonitors: [] },
    ]);
    const order: string[] = [];
    let release = () => {};
    vi.spyOn(svc, 'syncCompany').mockImplementation(async (id) => {
      order.push(id);
      if (id === 'g1') await new Promise<void>((r) => { release = r; });
      if (id === 'a1') release();
      return null;
    });
    await svc.syncAll();
    expect(order).toEqual(['g1', 'a1', 'g2']);
  });

  it('goes on with the boards unread for longest, and never runs beside an unfinished pass', async () => {
    const { svc, prisma } = setup(null);
    let finish = () => {};
    prisma.company.findMany.mockImplementation(() => new Promise((r) => { finish = () => r([]); }));
    const first = svc.runScheduledSync();
    await vi.waitFor(() => expect(prisma.company.findMany).toHaveBeenCalled());
    await svc.runScheduledSync();
    expect(prisma.company.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.company.findMany.mock.calls[0][0].orderBy).toEqual({ lastScrapedAt: { sort: 'asc', nulls: 'first' } });
    finish();
    await first;
  });

  it('does nothing when another instance holds the lock', async () => {
    const { svc, prisma, ephemeral } = setup(null);
    ephemeral.acquireLock.mockResolvedValue(false);
    await svc.runScheduledSync();
    expect(prisma.company.findMany).not.toHaveBeenCalled();
  });
});

describe('DiscoveryService follow detail and check now', () => {
  it("won't show or check another user's follow", async () => {
    const { svc, prisma } = setup(null);
    prisma.careerMonitor.findFirst.mockResolvedValue(null);
    await expect(svc.followDetail('u1', 'm9')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.checkNow('u1', 'm9')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.careerMonitor.findFirst.mock.calls[0][0].where).toEqual({ id: 'm9', userId: 'u1' });
  });

  it('returns the company with its open roles', async () => {
    const { svc, prisma } = setup(null);
    prisma.careerMonitor.findFirst.mockResolvedValue({
      id: 'm1', userId: 'u1', lastChecked: null,
      company: { id: 'co1', name: 'Acme', _count: { jobListings: 1 }, jobListings: [{ id: 'j1', title: 'Engineer', location: 'Remote', url: 'https://example.com/j1', postedAt: null }] },
    });
    const d = await svc.followDetail('u1', 'm1');
    expect(d.roles).toHaveLength(1);
    expect((d.company as any).jobListings).toBeUndefined();
  });

  it('reports unsupported sites and rate limits repeated checks', async () => {
    const { svc, prisma, ephemeral } = setup(null);
    prisma.careerMonitor.findFirst.mockResolvedValue({ id: 'm1', companyId: 'co1' });
    vi.spyOn(svc, 'syncCompany').mockResolvedValue(null);
    expect((await svc.checkNow('u1', 'm1')).supported).toBe(false);
    ephemeral.acquireLock.mockResolvedValue(false);
    await expect(svc.checkNow('u1', 'm1')).rejects.toMatchObject({ status: 429 });
  });
});

describe('ALL_BOARDS', () => {
  it('has each board once, with a name and a token that is safe in an address', () => {
    const keys = ALL_BOARDS.map((b) => `${b.atsProvider}/${b.atsBoardToken.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ALL_BOARDS.filter((b) => !b.name.trim() || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(b.atsBoardToken))).toEqual([]);
  });
});
