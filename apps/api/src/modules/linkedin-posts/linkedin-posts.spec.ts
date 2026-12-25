import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { publishedAddresses } from '../recruiter-emails/addresses';
import { LinkedInPostsService } from './linkedin-posts.service';
import { canonicalPostUrl, guessCompany, guessRole } from './read-post';

const POST = `🚀 Acme Labs is hiring!
We are looking for a Senior Backend Engineer in Bengaluru.
Skills: Java, Kafka, AWS.
Interested? Share your resume at priya@acmelabs.com
#hiring #backend`;

describe('reading a pasted post', () => {
  it('finds the role, the company and the hiring address', () => {
    expect(guessRole(POST)).toBe('Senior Backend Engineer');
    expect(guessCompany(POST)).toBe('Acme Labs');
    expect(publishedAddresses(POST).map((a) => a.email)).toEqual(['priya@acmelabs.com']);
  });
  it.each([
    ['We’re hiring Software Engineers at Globex. DM me!', 'Software Engineer', 'Globex'],
    ['Hiring: SDE 2 | Location: Pune\nCompany: Initech Systems', 'SDE 2', 'Initech Systems'],
    ['Join Umbrella Corp as a Full Stack Developer', 'Full Stack Developer', 'Umbrella Corp'],
    ['My team at Hooli has an opening for a Frontend Engineer II', 'Frontend Engineer II', 'Hooli'],
    ['𝗛𝗶𝗿𝗶𝗻𝗴 𝗮 𝗗𝗮𝘁𝗮 𝗘𝗻𝗴𝗶𝗻𝗲𝗲𝗿', 'Data Engineer', null],
  ])('%s', (text, role, company) => {
    expect(guessRole(text)).toBe(role);
    expect(guessCompany(text)).toBe(company);
  });
  it('guesses nothing when the post does not say', () => {
    expect(guessRole('Great week with great people. Thank you all!')).toBeNull();
    expect(guessCompany('We are hiring, message me')).toBeNull();
  });
  it('keeps only the plain address of a post', () => {
    const plain = 'https://www.linkedin.com/feed/update/urn:li:activity:7277000000000000000/';
    expect(canonicalPostUrl('https://www.linkedin.com/posts/priya-s_hiring-java-activity-7277000000000000000-AbCd?utm_source=share&rcm=x')).toBe(plain);
    expect(canonicalPostUrl('https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A7277000000000000000/')).toBe(plain);
    for (const bad of ['https://www.linkedin.com/jobs/view/7277000000000000000/', 'https://linkedin.com.evil.com/posts/a-activity-7277000000000000000-x', 'javascript:alert(1)', 'x']) {
      expect(canonicalPostUrl(bad)).toBeNull();
    }
  });
});

function setup(before: any = null) {
  const prisma: any = {
    application: { findFirst: vi.fn(async () => before), create: vi.fn(async () => ({ id: 'a1' })), update: vi.fn() },
    resume: { findFirst: vi.fn(async () => ({ contentJson: { skills: ['Java', 'Kafka'] }, rawText: '' })) },
    jobPreference: { findUnique: vi.fn(async () => ({ keywords: ['backend engineer'] })) },
    company: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: 'c1' })) },
  };
  const outreach: any = { create: vi.fn() };
  return { svc: new LinkedInPostsService(prisma, outreach), prisma, outreach };
}
const dto = { text: POST, url: 'https://www.linkedin.com/posts/priya-s_x-activity-7277000000000000000-AbCd', title: 'Senior Backend Engineer', company: 'Acme Labs' };

describe('saving a post', () => {
  it('makes a job only this user has, scored by rules, with both messages', async () => {
    const { svc, prisma, outreach } = setup();
    const saved = await svc.save('u1', dto);
    expect(saved).toMatchObject({ applicationId: 'a1', created: true, addresses: [{ email: 'priya@acmelabs.com' }] });
    expect(saved.score).toBeGreaterThan(0);
    const data = prisma.application.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ matchSource: 'rules', status: 'matched', job: { create: { platform: 'linkedin_post' } } });
    expect(outreach.create.mock.calls.map((c: any[]) => c[2])).toEqual(['connection', 'fit']);
    const other = setup();
    await other.svc.save('u2', dto);
    expect(other.prisma.application.create.mock.calls[0][0].data.job.create.url).not.toBe(data.job.create.url);
  });
  it('saving it again adds nothing and brings back a removed one', async () => {
    const { svc, prisma } = setup({ id: 'a9', archivedAt: new Date(), matchScore: 80, matchReason: 'x' });
    expect(await svc.save('u1', dto)).toMatchObject({ applicationId: 'a9', created: false });
    expect(prisma.application.create).not.toHaveBeenCalled();
    expect(prisma.application.update).toHaveBeenCalledWith({ where: { id: 'a9' }, data: { archivedAt: null } });
  });
  it('asks for the post’s own link', async () => {
    await expect(setup().svc.save('u1', { ...dto, url: 'https://www.linkedin.com/feed/' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
