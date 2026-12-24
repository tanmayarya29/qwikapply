import { describe, it, expect, vi } from 'vitest';
import { repairBulletGrounding, describeRepair, alignBullets } from './resume-grounding';
import { LlmError } from '../llm/llm.types';

const master = () => ({
  summary: 'Backend engineer who ships reliable services.',
  experience: [
    {
      company: 'Example Corp', role: 'Software Engineer', startDate: 'Jan 2020', endDate: 'Present',
      bullets: ['Cut p95 latency 40% by adding Redis caching', 'Built APIs', 'Ran on-call'],
    },
    { company: 'Sample Labs', role: 'Intern', startDate: 'Jun 2019', endDate: 'Aug 2019', bullets: ['Wrote Python scripts'] },
  ],
  education: [],
  skills: ['TypeScript', 'Node.js', 'Redis', 'PostgreSQL', 'Python'],
});

const withBullets = (b: string[], mut?: (c: any) => void) => {
  const c = master();
  c.experience[0].bullets = b;
  mut?.(c);
  return c;
};

const llmReturning = (flagged: string[] | ((payload: any) => string[]) = [], summaryUnsupported = false) => ({
  generateJSON: vi.fn(async (_t: string, _s: string, user: string) => ({
    flagged: typeof flagged === 'function' ? flagged(JSON.parse(user)) : flagged,
    summaryUnsupported,
  })),
}) as any;

const llmThrowing = () => ({ generateJSON: vi.fn(async () => { throw new LlmError('rate_limit', 'slow down'); }) }) as any;

const bulletsOf = (r: any, i = 0) => r.content.experience[i].bullets as string[];

describe('repairBulletGrounding', () => {
  it('reverts the live example: PostgreSQL was never claimed for that job (rule b)', async () => {
    const llm = llmReturning();
    const t = withBullets([
      'Cut p95 latency 40% by adding Redis caching and optimizing PostgreSQL data pipelines', 'Built APIs', 'Ran on-call',
    ]);
    const r = await repairBulletGrounding(llm, master(), t);
    expect(bulletsOf(r)[0]).toBe('Cut p95 latency 40% by adding Redis caching');
    expect(r.report.revertedBullets).toBe(1);
    expect(llm.generateJSON).not.toHaveBeenCalled();
  });

  it('reverts a changed number (40% -> 45%) but tolerates "40 %"', async () => {
    const r = await repairBulletGrounding(llmReturning(), master(), withBullets(['Cut p95 latency 45% by adding Redis caching']));
    expect(bulletsOf(r)[0]).toBe('Cut p95 latency 40% by adding Redis caching');
    expect(r.report.revertedBullets).toBe(1);
    const ok = await repairBulletGrounding(llmReturning(), master(), withBullets(['Reduced p95 latency 40 % with Redis caching']));
    expect(bulletsOf(ok)[0]).toBe('Reduced p95 latency 40 % with Redis caching');
    expect(ok.report.revertedBullets).toBe(0);
  });

  it('keeps a pure rewording', async () => {
    const llm = llmReturning();
    const r = await repairBulletGrounding(llm, master(), withBullets(['Designed and built APIs']));
    expect(bulletsOf(r)).toEqual(['Designed and built APIs']);
    expect(r.report).toMatchObject({ revertedBullets: 0, droppedBullets: 0, verifierSkipped: false });
    expect(llm.generateJSON).toHaveBeenCalledTimes(1);
  });

  it('drops an invented extra bullet', async () => {
    const r = await repairBulletGrounding(llmReturning(), master(), withBullets(['Built APIs', 'Mentored a team of designers on branding']));
    expect(bulletsOf(r)).toEqual(['Built APIs']);
    expect(r.report.droppedBullets).toBe(1);
  });

  it('lets a source back at most one tailored bullet', async () => {
    expect(alignBullets(['Built APIs', 'Built APIs quickly'], ['Built APIs'])).toEqual([0, -1]);
  });

  it('reverts Node.js added to a bullet when it only exists in the skills list', async () => {
    const r = await repairBulletGrounding(llmReturning(), master(), withBullets(['Built Node.js APIs']));
    expect(bulletsOf(r)).toEqual(['Built APIs']);
    expect(r.report.revertedBullets).toBe(1);
  });

  it('reverts a bullet the verifier flags', async () => {
    const llm = llmReturning((p) => p.bullets.filter((b: any) => /incident response/.test(b.tailored)).map((b: any) => b.id));
    const r = await repairBulletGrounding(llm, master(), withBullets(['Built APIs', 'Ran on-call rotation leading incident response']));
    expect(bulletsOf(r)).toEqual(['Built APIs', 'Ran on-call']);
    expect(r.report.revertedBullets).toBe(1);
    expect(r.report.verifierSkipped).toBe(false);
  });

  it('fails closed when the verifier throws: every changed bullet reverts', async () => {
    const r = await repairBulletGrounding(llmThrowing(), master(), withBullets(['Designed and built APIs', 'Ran on-call rotation leading incident response']));
    expect(bulletsOf(r)).toEqual(['Built APIs', 'Ran on-call']);
    expect(r.report).toMatchObject({ revertedBullets: 2, verifierSkipped: true });
    expect(describeRepair(r.report)).toContain('could not double-check');
  });

  it('fails closed on invalid verifier output', async () => {
    const llm = { generateJSON: vi.fn(async () => ({ nope: true })) } as any;
    const r = await repairBulletGrounding(llm, master(), withBullets(['Designed and built APIs']));
    expect(bulletsOf(r)).toEqual(['Built APIs']);
    expect(r.report.verifierSkipped).toBe(true);
  });

  it('reverts a summary that mentions a skill not in the resume', async () => {
    const t = withBullets(master().experience[0].bullets, (c) => { c.summary = 'Backend engineer experienced with Kubernetes.'; });
    const r = await repairBulletGrounding(llmReturning(), master(), t);
    expect(r.content).toMatchObject({ summary: master().summary });
    expect(r.report.summaryReverted).toBe(true);
  });

  it('keeps a grounded summary rewording, and reverts it when the verifier flags it', async () => {
    const t = withBullets(master().experience[0].bullets, (c) => { c.summary = 'Backend engineer shipping reliable Redis-backed services.'; });
    const ok = await repairBulletGrounding(llmReturning(), master(), t);
    expect((ok.content as any).summary).toBe(t.summary);
    const bad = await repairBulletGrounding(llmReturning([], true), master(), t);
    expect((bad.content as any).summary).toBe(master().summary);
    expect(bad.report.summaryReverted).toBe(true);
  });

  it('filters the skills list to skills in the master', async () => {
    const t = withBullets(master().experience[0].bullets, (c) => { c.skills = ['redis', 'Kubernetes', 'Python']; });
    const r = await repairBulletGrounding(llmReturning(), master(), t);
    expect((r.content as any).skills).toEqual(['redis', 'Python']);
    expect(r.report.skillsDropped).toEqual(['Kubernetes']);
    expect(describeRepair(r.report)).toContain('1 skill');
  });

  it('is silent when nothing was repaired', async () => {
    const r = await repairBulletGrounding(llmReturning(), master(), master());
    expect(describeRepair(r.report)).toBe('');
  });
});
