import { describe, it, expect, vi } from 'vitest';
import { LlmError } from '../llm/llm.types';
import { MatchingService } from './matching.service';

const resumeContent = { summary: 'Senior TypeScript and NestJS backend engineer', skills: ['TypeScript', 'NestJS'], experience: [] };

function jobRow(id: string, over: any = {}) {
  return { id, companyId: 'c1', title: `Backend ${id}`, location: 'Remote', description: 'Build APIs', postedAt: null, company: { name: 'Acme' }, ...over };
}

function setup(opts: { jobs?: any[]; rankedIds?: string[]; sims?: number[]; minScore?: number | null } = {}) {
  const jobs = opts.jobs ?? [jobRow('j1'), jobRow('j2'), jobRow('j3')];
  const ranked = (opts.rankedIds ?? jobs.map((j) => j.id)).map((id, i) => ({ id, sim: opts.sims?.[i] ?? 0.9 }));
  const prisma: any = {
    careerMonitor: { findMany: vi.fn().mockResolvedValue([{ companyId: 'c1', keywords: [] }]) },
    jobPreference: { findUnique: vi.fn().mockResolvedValue(null) },
    applicationProfile: { findUnique: vi.fn(async (): Promise<any> => null) },
    jobListing: { findMany: vi.fn().mockResolvedValue(jobs) },
    resume: { findFirst: vi.fn().mockResolvedValue({ id: 'r1', contentJson: resumeContent }) },
    autopilotSettings: { findUnique: vi.fn().mockResolvedValue(opts.minScore === null ? null : { minMatchScore: opts.minScore ?? 60 }) },
    application: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 1 }), createMany: vi.fn().mockImplementation(async ({ data }: any) => ({ count: data.length })) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('FROM resumes')) return [{ emb: null, model: null }];
      if (sql.includes('IS DISTINCT FROM')) return jobs.map((j) => ({ id: j.id, title: j.title, location: j.location, description: j.description }));
      if (sql.includes('<=>')) return ranked;
      throw new Error(`unexpected sql ${sql}`);
    }),
  };
  const llm: any = {
    embed: vi.fn().mockImplementation(async (texts: string[]) => ({ vectors: texts.map(() => [0.1, 0.2, 0.3]), provider: 'gemini', model: 'emb-1' })),
    next: vi.fn(async (): Promise<any> => null), hasOther: vi.fn(async () => true), generateJSON: vi.fn(),
  };
  const llmConfig: any = { getEmbedRoute: vi.fn().mockResolvedValue([{ provider: 'gemini', model: 'emb-1' }]) };
  const store = new Map<string, string>();
  const ephemeral: any = {
    acquireLock: vi.fn().mockResolvedValue(true),
    releaseLock: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockImplementation(async (k: string) => store.get(k) ?? null),
    set: vi.fn().mockImplementation(async (k: string, v: string) => { store.set(k, v); }),
  };
  return { svc: new MatchingService(prisma, llm, llmConfig, ephemeral), prisma, llm, ephemeral, store };
}

describe('MatchingService.matchForUser', () => {
  it('only considers candidates from followed companies without applications (query shape)', async () => {
    const { svc, prisma } = setup();
    await svc.findCandidates('u1');
    const where = prisma.jobListing.findMany.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.companyId).toEqual({ in: ['c1'] });
    expect(where.applications).toEqual({ none: { userId: 'u1' } });
  });

  it('clears untouched matches older than the chosen window, and brings them back when it is widened', async () => {
    const { svc, prisma } = setup();
    const now = new Date('2027-01-02T12:00:00Z');
    prisma.jobPreference.findUnique.mockResolvedValue({ postedWithin: 'week' });
    await svc.clearOld('u1', now);
    const [[back], [old]] = prisma.application.updateMany.mock.calls;
    const since = new Date('2026-12-26T12:00:00Z');
    expect(back).toMatchObject({ where: { userId: 'u1', status: 'skipped', lastError: 'too_old' }, data: { status: 'matched', lastError: null } });
    expect(old.where).toMatchObject({ userId: 'u1', status: 'matched', submitAttemptedAt: null, OR: [{ job: { postedAt: { lt: since } } }, { createdAt: { lt: since }, job: { postedAt: null } }] });
    expect(old.data).toMatchObject({ status: 'skipped', lastError: 'too_old' });

    prisma.application.updateMany.mockClear();
    prisma.jobPreference.findUnique.mockResolvedValue({ postedWithin: 'month' });
    await svc.clearOld('u1', now);
    expect(prisma.application.updateMany).toHaveBeenCalledTimes(1); // only brings back
  });

  it('stops asking AI after two refusals in a row and leaves the rest for the next run', async () => {
    const { svc, llm } = setup({ jobs: Array.from({ length: 40 }, (_, i) => jobRow(`j${i}`)) });
    llm.generateJSON.mockRejectedValue(new LlmError('rate_limited' as any, 'busy'));
    await svc.matchForUser('u1');
    expect(llm.generateJSON.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('runs the vector prefilter with bound parameters, never interpolating', async () => {
    const { svc, prisma, llm } = setup();
    llm.generateJSON.mockResolvedValue({ matches: [] });
    await svc.matchForUser('u1');
    const call = prisma.$queryRaw.mock.calls.find((c: any[]) => c[0].join('?').includes('<=>'));
    const [strings, ...values] = call;
    const sql = strings.join('?');
    expect(sql).toContain('ANY(');
    expect(sql).not.toContain('j1');
    expect(sql).not.toContain('[0.1');
    expect(values).toContain('[0.1,0.2,0.3]');
    expect(values).toContainEqual(['j1', 'j2', 'j3']);
    expect(values).toContain('emb-1');
  });

  it('gives AI the user’s own country first, and keeps some places for the closest matches anywhere', async () => {
    const abroad = Array.from({ length: 60 }, (_, i) => jobRow(`x${i}`, { countries: ['germany'] }));
    const home = Array.from({ length: 130 }, (_, i) => jobRow(`h${i}`, { countries: ['india'] }));
    const { svc, prisma, llm } = setup({ jobs: [...abroad, ...home] });
    prisma.applicationProfile.findUnique.mockResolvedValue({ country: 'India' });
    const read: string[] = [];
    llm.generateJSON.mockImplementation(async (...args: any[]) => { read.push(...(JSON.stringify(args).match(/\b[xh]\d+\b/g) ?? [])); return { matches: [] }; });
    await svc.matchForUser('u1');
    const order = [...new Set(read)];
    expect(order).toHaveLength(160);
    expect(order.slice(0, 120).every((id) => id.startsWith('h'))).toBe(true);
    expect(order.slice(120)).toEqual(abroad.slice(0, 40).map((j) => j.id));
  });

  it('writes embeddings via parameterized UPDATE with ::vector', async () => {
    const { svc, prisma, llm } = setup();
    llm.generateJSON.mockResolvedValue({ matches: [] });
    await svc.matchForUser('u1');
    const ups = prisma.$executeRaw.mock.calls.filter((c: any[]) => c[0].join('?').includes('UPDATE job_listings'));
    expect(ups).toHaveLength(3);
    expect(ups[0][0].join('?')).toContain('::vector');
    expect(ups[0].slice(1)).toEqual(['[0.1,0.2,0.3]', 'emb-1', 'j1']);
  });

  it('creates matched applications at/above threshold with skipDuplicates, drops foreign ids, clamps scores', async () => {
    const { svc, prisma, llm } = setup({ minScore: 60 });
    llm.generateJSON.mockResolvedValue({
      matches: [
        { jobId: 'j1', score: 92.4, reason: 'Strong TypeScript/NestJS overlap' },
        { jobId: 'j2', score: 59, reason: 'Too junior' },
        { jobId: 'foreign', score: 99, reason: 'hallucinated' },
        { jobId: 'j3', score: 250, reason: 'x'.repeat(200) },
      ],
    });
    const res = await svc.matchForUser('u1');
    const arg = prisma.application.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data.map((d: any) => [d.jobId, d.matchScore, d.status])).toEqual([['j1', 92, 'matched'], ['j3', 100, 'matched']]);
    expect(arg.data[1].matchReason).toHaveLength(140);
    expect(res.created).toBe(2);
    expect(llm.generateJSON.mock.calls[0][0]).toBe('job_match');
  });

  it('uses the default threshold of 60 without a settings row and remembers below-threshold jobs', async () => {
    const { svc, prisma, llm, store } = setup({ minScore: null });
    llm.generateJSON.mockResolvedValue({ matches: [{ jobId: 'j1', score: 60, reason: 'ok' }, { jobId: 'j2', score: 59, reason: 'no' }] });
    await svc.matchForUser('u1');
    expect(prisma.application.createMany.mock.calls[0][0].data.map((d: any) => d.jobId)).toEqual(['j1']);
    expect([...store.keys()].some((k) => k.endsWith(':j2'))).toBe(true);
    expect([...store.keys()].some((k) => k.endsWith(':j1'))).toBe(false);
  });

  it('reranks in batches of 8', async () => {
    const jobs = Array.from({ length: 17 }, (_, i) => jobRow(`j${i}`));
    const { svc, llm } = setup({ jobs });
    llm.generateJSON.mockResolvedValue({ matches: [] });
    await svc.matchForUser('u1');
    expect(llm.generateJSON).toHaveBeenCalledTimes(3);
  });

  it('falls back to similarity only when sim >= 0.75 and the LLM is unavailable', async () => {
    const { svc, prisma, llm } = setup({ sims: [0.91, 0.74, 0.8] });
    llm.generateJSON.mockRejectedValue(new LlmError('rate_limit', 'cooling down'));
    const res = await svc.matchForUser('u1');
    const data = prisma.application.createMany.mock.calls[0][0].data;
    expect(data.map((d: any) => [d.jobId, d.matchScore, d.matchReason])).toEqual([
      ['j1', 91, 'Similarity match (AI review pending)'],
      ['j3', 80, 'Similarity match (AI review pending)'],
    ]);
    expect(res.llmUnavailable).toBe(true);
  });

  it('creates nothing when the LLM is down and nothing is similar enough', async () => {
    const { svc, prisma, llm } = setup({ sims: [0.5, 0.6, 0.7] });
    llm.generateJSON.mockRejectedValue(new LlmError('rate_limit', 'cooling down'));
    await svc.matchForUser('u1');
    expect(prisma.application.createMany).not.toHaveBeenCalled();
  });

  it('skips when the user has no master resume', async () => {
    const a = setup();
    a.prisma.resume.findFirst.mockResolvedValue(null);
    expect((await a.svc.matchForUser('u1')).skipped).toBe('no_resume');
  });

  it('matches by rules when no embedding provider is usable, and marks those matches', async () => {
    const jobs = [
      jobRow('fit', { title: 'Backend Engineer', description: 'TypeScript and NestJS. Nothing else.' }),
      jobRow('poor', { title: 'iOS Developer', description: 'Swift and Flutter.' }),
    ];
    const b = setup({ jobs });
    b.prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['Backend Engineer'] });
    b.llm.embed.mockRejectedValue(new LlmError('auth', 'no provider'));
    const res = await b.svc.matchForUser('u1');
    expect(res).toMatchObject({ byRules: true, created: 1 });
    expect(b.llm.generateJSON).not.toHaveBeenCalled();
    const { data } = b.prisma.application.createMany.mock.calls[0][0];
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ jobId: 'fit', status: 'matched', matchSource: 'rules' });
    expect(data[0].matchReason).toContain('TypeScript');
  });

  it('offers jobs from companies the user does not follow only when the title fits a role they want', async () => {
    const jobs = [
      jobRow('followed', { title: 'Data Engineer' }),
      jobRow('wanted', { companyId: 'other', title: 'Senior Back-end Developer' }),
      jobRow('unwanted', { companyId: 'other', title: 'Account Executive' }),
    ];
    const b = setup({ jobs });
    expect((await b.svc.findCandidates('u1')).map((j) => j.id)).toEqual(['followed']);
    b.prisma.jobPreference.findUnique.mockResolvedValue({ keywords: ['Backend Engineer'] });
    expect((await b.svc.findCandidates('u1')).map((j) => j.id)).toEqual(['followed', 'wanted']);
    b.prisma.careerMonitor.findMany.mockResolvedValue([]);
    expect((await b.svc.findCandidates('u1')).map((j) => j.id)).toEqual(['wanted']);
  });

  it('never updates existing applications, except ones cleared for age that are fresh again', async () => {
    const { svc, prisma, llm } = setup();
    prisma.application.update = vi.fn();
    prisma.application.updateMany = vi.fn().mockResolvedValue({ count: 0 });
    prisma.application.upsert = vi.fn();
    llm.generateJSON.mockResolvedValue({ matches: [{ jobId: 'j1', score: 90, reason: 'a' }] });
    await svc.matchForUser('u1');
    expect(prisma.application.update).not.toHaveBeenCalled();
    expect(prisma.application.updateMany.mock.calls.map((c: any[]) => c[0].where.lastError)).toEqual(['too_old']);
    expect(prisma.application.upsert).not.toHaveBeenCalled();
  });
});

describe('MatchingService.requestRun', () => {
  it('rate-limits via a 10 minute lock', async () => {
    const { svc, ephemeral } = setup();
    ephemeral.acquireLock.mockResolvedValueOnce(false);
    expect(await svc.requestRun('u1')).toBe(false);
    expect(ephemeral.acquireLock).toHaveBeenCalledWith('matching-run:u1', 600);
  });
  it('also lets AI replace provisional scores, after a rules-only match too, but not while AI is down', async () => {
    const { svc } = setup();
    const rescore = vi.spyOn(svc, 'scoreUnscoredApplications').mockResolvedValue({ scored: 0 });
    const match = vi.spyOn(svc, 'matchForUser').mockResolvedValueOnce({ userId: 'u1', candidates: 1, scored: 1, created: 0, llmUnavailable: true });
    await svc.requestRun('u1');
    await vi.waitFor(() => expect(match).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(rescore).not.toHaveBeenCalled();
    match.mockResolvedValueOnce({ userId: 'u1', candidates: 1, scored: 1, created: 0, byRules: true });
    await svc.requestRun('u1');
    await vi.waitFor(() => expect(rescore).toHaveBeenCalledWith('u1'));
  });
});

describe('MatchingService.ensureJobEmbeddings pacing', () => {
  it("uses the user's own AI key", async () => {
    const t = setup();
    t.llm.generateJSON.mockResolvedValue({ matches: [] });
    await t.svc.matchForUser('u1');
    expect(t.llm.embed.mock.calls.every((c: any[]) => c[1]?.userId === 'u1')).toBe(true);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => jobRow(`j${i}`));

  it('waits out a per-minute rate limit and retries the chunk', async () => {
    const t = setup({ jobs: many(25) });
    t.svc.sleep = vi.fn(async () => {});
    let calls = 0;
    t.llm.embed.mockImplementation(async (texts: string[]) => {
      calls++;
      if (calls === 2) throw new LlmError('rate_limit', 'tpm', 30_000);
      return { vectors: texts.map(() => [0.1]), provider: 'gemini', model: 'emb-1' };
    });
    const res = await t.svc.ensureJobEmbeddings(many(25).map((j) => j.id));
    expect(t.svc.sleep).toHaveBeenCalledWith(30_500);
    expect(res.embedded).toBe(25);
  });

  it('keeps partial progress when the retry also fails', async () => {
    const t = setup({ jobs: many(25) });
    t.svc.sleep = vi.fn(async () => {});
    let calls = 0;
    t.llm.embed.mockImplementation(async (texts: string[]) => {
      calls++;
      if (calls >= 2) throw new LlmError('rate_limit', 'tpm', 30_000);
      return { vectors: texts.map(() => [0.1]), provider: 'gemini', model: 'emb-1' };
    });
    const res = await t.svc.ensureJobEmbeddings(many(25).map((j) => j.id));
    expect(res.embedded).toBe(20);
  });

  it('still throws when nothing could be embedded', async () => {
    const t = setup({ jobs: many(5) });
    t.svc.sleep = vi.fn(async () => {});
    t.llm.embed.mockRejectedValue(new LlmError('auth', 'no key'));
    await expect(t.svc.ensureJobEmbeddings(many(5).map((j) => j.id))).rejects.toBeInstanceOf(LlmError);
  });
});

describe('MatchingService.scoreUnscoredApplications', () => {
  function scoreSetup(over: { apps?: any[]; llmResult?: any; llmError?: Error; resume?: any; lock?: boolean } = {}) {
    const s = setup();
    const apps = over.apps ?? [
      { id: 'a1', job: jobRow('j1') },
      { id: 'a2', job: jobRow('j2') },
    ];
    s.prisma.application.findMany = vi.fn().mockResolvedValue(apps);
    s.prisma.application.updateMany = vi.fn().mockResolvedValue({ count: 1 });
    if (over.resume !== undefined) s.prisma.resume.findFirst = vi.fn().mockResolvedValue(over.resume);
    if (over.lock === false) s.ephemeral.acquireLock.mockResolvedValue(false);
    if (over.llmError) s.llm.generateJSON.mockRejectedValue(over.llmError);
    else s.llm.generateJSON.mockResolvedValue(over.llmResult ?? { matches: [{ jobId: 'j1', score: 82, reason: 'Strong fit' }, { jobId: 'j2', score: 55, reason: 'Partial' }] });
    return s;
  }

  it('writes only the score, reason and source, guarded to the user and to matched rows AI has not scored', async () => {
    const { svc, prisma } = scoreSetup();
    const res = await svc.scoreUnscoredApplications('u1');
    expect(res.scored).toBe(2);
    const calls = prisma.application.updateMany.mock.calls.map((c: any[]) => c[0]);
    expect(calls[0].where).toMatchObject({ id: 'a1', userId: 'u1', status: 'matched', OR: [{ matchScore: null }, { matchSource: { in: ['rules', 'similarity', 'local'] } }] });
    expect(Object.keys(calls[0].data).sort()).toEqual(['matchReason', 'matchScore', 'matchSource']);
    expect(calls[0].data).toMatchObject({ matchScore: 82, matchReason: 'Strong fit', matchSource: 'ai' });
    expect(prisma.application.createMany).not.toHaveBeenCalled();
  });

  const byMac = async (_t: any, _s: any, _u: any, _schema: any, opts: any) => {
    opts.onAnswer({ provider: 'ollama', model: 'm' });
    return { matches: [{ jobId: 'j1', score: 82, reason: 'Fit' }, { jobId: 'j2', score: 30, reason: 'No' }] };
  };
  const sources = (prisma: any) => prisma.application.updateMany.mock.calls.map((c: any[]) => c[0].data.matchSource);

  it('keeps what the model on the computer passes for a second look, and takes its no', async () => {
    const t = scoreSetup();
    t.llm.generateJSON.mockImplementation(byMac);
    await t.svc.scoreUnscoredApplications('u1');
    expect(sources(t.prisma)).toEqual(['local', 'ai']);
  });

  it('does not ask the same model again, and takes its word when the owner uses no other', async () => {
    const t = scoreSetup();
    t.llm.next.mockResolvedValue({ provider: 'ollama', model: 'm' });
    t.llm.hasOther.mockResolvedValue(false);
    t.llm.generateJSON.mockImplementation(byMac);
    await t.svc.scoreUnscoredApplications('u1');
    expect(t.prisma.application.findMany.mock.calls[0][0].where.OR).toEqual([{ matchScore: null }, { matchSource: { in: ['rules', 'similarity'] } }]);
    expect(sources(t.prisma)).toEqual(['ai', 'ai']);
  });

  it('leaves jobs unscored (no invented number) when the LLM is unavailable', async () => {
    const { svc, prisma } = scoreSetup({ llmError: new LlmError('rate_limit', 'down') });
    expect((await svc.scoreUnscoredApplications('u1')).scored).toBe(0);
    expect(prisma.application.updateMany).not.toHaveBeenCalled();
  });

  it('does nothing without a resume, without unscored applications, or when another run holds the lock', async () => {
    const noResume = scoreSetup({ resume: null });
    expect((await noResume.svc.scoreUnscoredApplications('u1')).scored).toBe(0);
    expect(noResume.prisma.application.updateMany).not.toHaveBeenCalled();

    const none = scoreSetup({ apps: [] });
    expect((await none.svc.scoreUnscoredApplications('u1')).scored).toBe(0);

    const locked = scoreSetup({ lock: false });
    expect((await locked.svc.scoreUnscoredApplications('u1')).scored).toBe(0);
    expect(locked.prisma.application.findMany).not.toHaveBeenCalled();
  });

  it('needs no embeddings, and takes unscored jobs first, then the best rules scores', async () => {
    const { svc, prisma, llm } = scoreSetup();
    llm.embed.mockRejectedValue(new LlmError('auth', 'no embeddings'));
    expect((await svc.scoreUnscoredApplications('u1')).scored).toBe(2);
    expect(prisma.application.findMany.mock.calls[0][0].orderBy[0]).toEqual({ matchScore: { sort: 'desc', nulls: 'first' } });
  });

  it('ignores scores returned for jobs that are not in the batch', async () => {
    const { svc, prisma } = scoreSetup({ llmResult: { matches: [{ jobId: 'foreign', score: 99, reason: 'x' }, { jobId: 'j1', score: 70, reason: 'ok' }] } });
    expect((await svc.scoreUnscoredApplications('u1')).scored).toBe(1);
    expect(prisma.application.updateMany.mock.calls).toHaveLength(1);
  });
});
