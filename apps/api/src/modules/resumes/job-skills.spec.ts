import { describe, expect, it, vi } from 'vitest';
import { describeSkills, keepWhatTheJobAsks, skillsAsked } from './job-skills';
import { TailoredUpkeepService } from './tailored-upkeep.service';

const own = {
  personalInfo: { name: 'Ada Example', email: 'ada@example.com' },
  summary: 'Backend engineer.',
  experience: [
    { company: 'Acme', role: 'Engineer', startDate: '2022', endDate: 'Present', bullets: ['Built order services in Node.js and PostgreSQL for 3 teams', 'Moved nightly jobs to Kafka consumers', 'Mentored two interns on writing tests'] },
    { company: 'Initech', role: 'Intern', startDate: '2021', endDate: '2022', bullets: ['Wrote reports in Python'] },
  ],
  education: [{ institution: 'Example Institute', degree: 'B.Tech' }],
  skills: ['Node.js', 'PostgreSQL', 'Kafka', 'Python', 'Docker', 'Redis'],
  projects: [{ name: 'Chess', description: 'A game in Rust', bullets: [] }, { name: 'Shop', description: 'A store in PHP', bullets: [] }],
};
const job = 'We use Node.js, Kafka, Redis, Rust and Terraform.';
const shorter = {
  ...own,
  summary: 'Backend engineer for data platforms.',
  experience: [{ ...own.experience[0], bullets: ['Built order services for 3 teams in production'] }],
  skills: ['PostgreSQL', 'Node.js', 'Terraform'],
  projects: [],
};

describe('a tailored resume', () => {
  const kept: any = keepWhatTheJobAsks(own, shorter, job);
  it('has every skill of the user’s, the wanted ones first, and none the user lacks', () => {
    expect(kept.skills).toEqual(['Node.js', 'Kafka', 'Redis', 'PostgreSQL', 'Python', 'Docker']);
  });
  it('gets back wordings, bullets, jobs and projects that name a wanted skill', () => {
    expect(kept.experience.map((e: any) => [e.company, e.bullets])).toEqual([
      ['Acme', ['Built order services in Node.js and PostgreSQL for 3 teams', 'Moved nightly jobs to Kafka consumers']],
      ['Initech', ['Wrote reports in Python']],
    ]);
    expect(kept.projects.map((p: any) => p.name)).toEqual(['Chess']);
    expect(kept.summary).toBe('Backend engineer for data platforms.');
  });
  it('never names fewer of the wanted skills than the user’s own, and says what is missing', () => {
    const now = skillsAsked(job, kept);
    expect(now.named.sort()).toEqual(skillsAsked(job, own).named.sort());
    expect(describeSkills(now)).toBe('Your resume names 4 of the 5 skills this job asks for. Not on your resume: Terraform.');
    expect(describeSkills(skillsAsked('We sell flowers.', own))).toBe('');
  });
  it('is mended once when it was made before this rule', async () => {
    const update = vi.fn(async (_: any) => ({}));
    const request = vi.fn(async () => null);
    const prisma: any = { resume: { findMany: async () => [{ id: 'r1', userId: 'u1', contentJson: shorter, targetJob: { title: 'Engineer', description: job } }], findFirst: async () => ({ contentJson: own }), update } };
    expect(await new TailoredUpkeepService(prisma, {} as any, { request } as any).runOnce()).toBe(1);
    expect(update.mock.calls[0][0].data).toMatchObject({ atsScore: 80, contentJson: { skills: kept.skills } });
    expect(request).toHaveBeenCalledWith('u1', 'r1');
  });
  it('makes a PDF again that could not be saved, and goes on when one still fails', async () => {
    const request = vi.fn(async (_u: string, id: string) => (id === 'r1' ? null : 'key'));
    const prisma: any = { $queryRaw: vi.fn(async () => [{ id: 'r1', userId: 'u1' }, { id: 'r2', userId: 'u1' }]) };
    expect(await new TailoredUpkeepService(prisma, {} as any, { request } as any).saveMissingPdfs()).toBe(1);
    expect(request.mock.calls).toEqual([['u1', 'r1'], ['u1', 'r2']]);
  });
});
