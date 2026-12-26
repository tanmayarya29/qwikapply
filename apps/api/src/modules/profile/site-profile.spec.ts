import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { missingFromResume, profileJobs } from './profile-missing';
import { SiteProfileService } from './site-profile.service';

const NOW = new Date('2026-12-26T10:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const EXPERIENCE = 'Experience\nSoftware Engineer\nAcme · Full-time\nFeb 2024 - Present · 2 yrs\nPune, India · Hybrid\nBuilt things\nIntern\nBeta Labs · Internship\nJan 2023 - May 2023 · 5 mos\nPune, India';
const RESUME = { skills: ['Java', 'GCP'], experience: [{ company: 'Acme', title: 'Software Engineer', bullets: ['Used Kafka'] }] };

describe('what the resume lacks', () => {
  it('reads each job with its company and dates', () => {
    expect(profileJobs(EXPERIENCE)).toEqual([
      { title: 'Software Engineer', company: 'Acme', dates: 'Feb 2024 - Present' },
      { title: 'Intern', company: 'Beta Labs', dates: 'Jan 2023 - May 2023' },
    ]);
  });
  it('lists only what is nowhere on it, the most asked for first', () => {
    const missing = missingFromResume(RESUME, EXPERIENCE, ['Kafka', 'Google Cloud Platform (GCP)', 'Cucumber', 'Temporal'], ['We use Temporal']);
    expect(missing.skills).toEqual([{ skill: 'Temporal', jobs: 1 }, { skill: 'Cucumber', jobs: 0 }]);
    expect(missing.jobs.map((j) => j.company)).toEqual(['Beta Labs']);
    expect(missingFromResume(null, EXPERIENCE, ['Kafka'], [])).toEqual({ skills: [], jobs: [] });
  });
});

function setup(o: { rows?: any[]; easy?: object | null; anySite?: boolean; held?: string[] } = {}) {
  const rows: any[] = o.rows ?? [];
  const prisma: any = {
    siteProfile: {
      findMany: vi.fn(async () => rows),
      findUnique: vi.fn(async ({ where }: any) => rows.find((r) => r.site === where.userId_site.site) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => ({ count: rows.filter((r) => r.site === where.site).map((r) => Object.assign(r, data)).length })),
      upsert: vi.fn(async ({ create }: any) => void rows.push({ text: null, skills: [], readAt: null, ...create })),
      deleteMany: vi.fn(async () => void rows.splice(0)),
    },
    autopilotSettings: { findUnique: vi.fn(async () => (o.easy === undefined ? { linkedinApplyEnabled: true, linkedinHoldUntil: null } : o.easy)) },
    siteAccountSettings: { findUnique: vi.fn(async () => (o.anySite ? { anySiteAt: NOW } : null)) },
    siteApplying: { findMany: vi.fn(async () => (o.held ?? []).map((site) => ({ site }))) },
    resume: { findFirst: vi.fn(async () => ({ id: 'r1', contentJson: RESUME })), update: vi.fn(async () => ({})) },
  };
  const profile: any = { checkProfile: vi.fn(async () => ({ score: 80 })), comparedWith: vi.fn(async () => ({ contentJson: RESUME, jobTexts: [] })) };
  return { prisma, rows, svc: new SiteProfileService(prisma, profile) };
}
const row = (o: object = {}) => ({ site: 'linkedin', text: null, skills: [], askedAt: ago(20), readAt: null, ...o });

describe('reading a profile', () => {
  it('is due when asked for, and a week after the last time', async () => {
    const due = async (r: object, away = false) => (await setup({ rows: [row(r)] }).svc.due('u1', NOW, away)).due;
    expect(await due({})).toEqual(['linkedin']);
    expect(await due({ readAt: ago(3) })).toEqual([]);
    expect(await due({ readAt: ago(8) })).toEqual(['linkedin']);
    expect(await due({ readAt: ago(3), askedAt: ago(1) })).toEqual(['linkedin']);
    expect(await due({ readAt: ago(3), partial: true })).toEqual([]);
    expect(await due({ readAt: ago(3), partial: true }, true)).toEqual(['linkedin']);
    expect(await due({ readAt: ago(3) }, true)).toEqual([]);
    expect(await due({ readAt: ago(0.1), partial: true }, true)).toEqual([]);
  });
  it('stops with Easy Apply, and while LinkedIn’s check or warning is fresh', async () => {
    const due = async (easy: object | null) => (await setup({ rows: [row(), row({ site: 'naukri' })], easy }).svc.due('u1', NOW)).due;
    expect(await due(null)).toEqual(['naukri']);
    expect(await due({ linkedinApplyEnabled: true, linkedinHoldUntil: ago(-1) })).toEqual(['naukri']);
    await expect(setup({ easy: null }).svc.ask('u1', 'linkedin')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('reads other sites only for accounts that may, and not while one shows a warning', async () => {
    await expect(setup().svc.ask('u1', 'instahyre')).rejects.toBeInstanceOf(BadRequestException);
    expect(await setup({ anySite: true }).svc.ask('u1', 'instahyre')).toMatchObject({ on: true, waiting: true });
    expect((await setup({ rows: [row({ site: 'instahyre' })], held: ['instahyre'] }).svc.due('u1', NOW)).due).toEqual([]);
  });
  it('keeps what was read only while it is on', async () => {
    const { svc } = setup();
    const read = { site: 'linkedin' as const, text: EXPERIENCE, skills: ['Temporal', 'Temporal '] };
    await expect(svc.save('u1', read)).rejects.toBeInstanceOf(NotFoundException);
    expect(await svc.ask('u1', 'linkedin', ago(1))).toMatchObject({ on: true, waiting: true, check: null });
    await svc.save('u1', read, NOW);
    expect(await svc.get('u1', 'linkedin')).toMatchObject({ waiting: false, check: { score: 80 }, missing: { skills: [{ skill: 'Temporal' }] } });
    expect(await svc.stop('u1', 'linkedin')).toMatchObject({ on: false, check: null });
  });
  it('adds only ticked skills that the profile lists, once', async () => {
    const { svc, prisma } = setup({ rows: [row({ text: EXPERIENCE, skills: ['Temporal', 'java'], readAt: NOW })] });
    await expect(svc.addSkills('u1', 'linkedin', ['Invented'])).rejects.toBeInstanceOf(BadRequestException);
    await svc.addSkills('u1', 'linkedin', ['Temporal', 'java', 'Invented']);
    expect(prisma.resume.update.mock.calls[0][0].data.contentJson.skills).toEqual(['Java', 'GCP', 'Temporal']);
  });
});
