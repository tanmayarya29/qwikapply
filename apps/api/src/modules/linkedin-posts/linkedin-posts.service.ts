import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { POST_PLATFORM } from '../../common/manual-apply';
import { AppStatus } from '../applications/statuses';
import { parseJsonArray } from '../matching/matching.logic';
import { buildRulesProfile, scoreByRules } from '../matching/rules-match';
import { OutreachService } from '../outreach/outreach.service';
import { PrismaService } from '../prisma/prisma.service';
import { publishedAddresses } from '../recruiter-emails/addresses';
import type { PostReadingDto, SavedPostDto, SavePostDto } from './dto/linkedin-posts.dto';
import { canonicalPostUrl, guessCompany, guessRole } from './read-post';

/**
 * Posts about open roles that the user found on LinkedIn and pasted here. Nothing contacts LinkedIn. A saved post
 * becomes one of the user's jobs, so messages, people they know and emails work for it as for any other.
 */
@Injectable()
export class LinkedInPostsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outreach: OutreachService,
  ) {}

  read(text: string): PostReadingDto {
    return { title: guessRole(text), company: guessCompany(text), addresses: publishedAddresses(text) };
  }

  async save(userId: string, dto: SavePostDto, now = new Date()): Promise<SavedPostDto> {
    const plain = canonicalPostUrl(dto.url);
    if (!plain) throw new BadRequestException('Paste the post’s own link. On LinkedIn, open the post’s menu and choose “Copy link to post”');
    // Each user keeps their own copy: what one person pastes must never reach another.
    const url = `${plain}#${createHash('sha256').update(userId).digest('hex').slice(0, 16)}`;
    const text = dto.text.normalize('NFKC');
    const title = dto.title.trim();
    const addresses = publishedAddresses(text);

    const before = await this.prisma.application.findFirst({ where: { userId, job: { url } }, select: { id: true, archivedAt: true, matchScore: true, matchReason: true } });
    if (before) {
      if (before.archivedAt) await this.prisma.application.update({ where: { id: before.id }, data: { archivedAt: null } });
      await this.draft(userId, before.id);
      return { applicationId: before.id, created: false, score: before.matchScore, reason: before.matchReason, addresses };
    }

    const [resume, prefs] = await Promise.all([
      this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true, rawText: true } }),
      this.prisma.jobPreference.findUnique({ where: { userId }, select: { keywords: true } }),
    ]);
    const fit = scoreByRules({ title, description: text }, buildRulesProfile(resume?.contentJson, resume?.rawText, parseJsonArray(prefs?.keywords), now));
    const name = dto.company.trim();
    const company =
      (await this.prisma.company.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } })) ??
      (await this.prisma.company.create({ data: { name }, select: { id: true } }));
    const app = await this.prisma.application.create({
      data: {
        user: { connect: { id: userId } },
        status: AppStatus.MATCHED,
        matchScore: fit?.score ?? null,
        matchReason: fit?.reason ?? null,
        matchSource: 'rules',
        job: { create: { companyId: company.id, title, url, platform: POST_PLATFORM, description: text } },
        timeline: { create: { status: 'MATCHED', details: 'You saved a LinkedIn post', automated: false } },
      },
      select: { id: true },
    });
    await this.draft(userId, app.id);
    return { applicationId: app.id, created: true, score: fit?.score ?? null, reason: fit?.reason ?? null, addresses };
  }

  /** The two messages that suit someone who wrote a post. Drafts already there are kept. */
  private async draft(userId: string, applicationId: string) {
    await this.outreach.create(userId, applicationId, 'connection');
    await this.outreach.create(userId, applicationId, 'fit');
  }
}
