import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { asJsonObject } from '../matching/matching.logic';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationProfileService } from './application-profile.service';
import type { SiteProfileDto } from './dto/profile-response.dto';
import type { ReadSiteProfileDto } from './dto/profile.dto';
import { MIN_PROFILE_TEXT, type ProfileSite } from './profile-check';
import { missingFromResume } from './profile-missing';

const REFRESH_MS = 7 * 86_400_000;
/** Where only some of the skills could be read: again once the user is away, when the tab can be in front. */
const RETRY_MS = 6 * 3_600_000;

/**
 * The user's own profile on a job site, read by the extension in their signed-in browser: once when they turn it on, then
 * once a week. The text is kept so that the check is there when they come back, and deleted when they turn it off.
 */
@Injectable()
export class SiteProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profile: ApplicationProfileService,
  ) {}

  /** Sites whose profile the extension should read now. away: nobody is using the computer. */
  async due(userId: string, now = new Date(), away = false): Promise<{ due: ProfileSite[] }> {
    const [rows, linkedIn, held] = await Promise.all([
      this.prisma.siteProfile.findMany({ where: { userId } }),
      this.linkedInOn(userId, now),
      this.prisma.siteApplying.findMany({ where: { userId, holdUntil: { gt: now } }, select: { site: true } }),
    ]);
    return { due: rows.filter((r) => (r.site === 'linkedin' ? linkedIn : !held.some((h) => h.site === r.site))).filter((r) => !r.readAt || r.readAt < r.askedAt || now.getTime() - r.readAt.getTime() > (r.partial && away ? RETRY_MS : REFRESH_MS)).map((r) => r.site as ProfileSite) };
  }

  async save(userId: string, dto: ReadSiteProfileDto, now = new Date()): Promise<{ ok: true }> {
    if (dto.text.trim().length < MIN_PROFILE_TEXT) throw new BadRequestException('That is too little to be a profile.');
    const skills = [...new Set((dto.skills ?? []).map((s) => s.trim()).filter(Boolean))];
    // Only while it is on: the user may have turned it off a moment ago.
    const { count } = await this.prisma.siteProfile.updateMany({ where: { userId, site: dto.site }, data: { text: dto.text, skills, partial: dto.partial ?? false, readAt: now } });
    if (!count) throw new NotFoundException('Reading this profile is off.');
    return { ok: true };
  }

  async get(userId: string, site: ProfileSite): Promise<SiteProfileDto> {
    const row = await this.prisma.siteProfile.findUnique({ where: { userId_site: { userId, site } } });
    if (!row) return { on: false, waiting: false, readAt: null, partial: false, check: null, missing: null };
    const waiting = !row.readAt || row.readAt < row.askedAt;
    if (!row.text) return { on: true, waiting, readAt: null, partial: false, check: null, missing: null };
    const text = [row.text, row.skills.join('\n')].join('\n');
    const [check, compared] = await Promise.all([this.profile.checkProfile(userId, { site, text }, undefined, row.partial), this.profile.comparedWith(userId)]);
    return { on: true, waiting, readAt: row.readAt, partial: row.partial, check, missing: missingFromResume(compared.contentJson, row.text, row.skills, compared.jobTexts) };
  }

  /** Turns it on, or asks for a fresh look. */
  async ask(userId: string, site: ProfileSite, now = new Date()): Promise<SiteProfileDto> {
    if (site === 'linkedin' && !(await this.linkedInOn(userId))) throw new BadRequestException('Turn on Easy Apply first. Its warning covers this too.');
    // The other sites ban this as well: only for accounts whose owner chose every job site from the terminal.
    if (site !== 'linkedin' && !(await this.prisma.siteAccountSettings.findUnique({ where: { userId }, select: { anySiteAt: true } }))?.anySiteAt) throw new BadRequestException('Reading this profile isn’t open for your account. Paste it instead.');
    await this.prisma.siteProfile.upsert({ where: { userId_site: { userId, site } }, create: { userId, site, askedAt: now }, update: { askedAt: now } });
    return this.get(userId, site);
  }

  async stop(userId: string, site: ProfileSite): Promise<SiteProfileDto> {
    await this.prisma.siteProfile.deleteMany({ where: { userId, site } });
    return this.get(userId, site);
  }

  /** Easy Apply is the one switch for everything the extension does on LinkedIn, and a check or warning there stops it for a day. */
  private async linkedInOn(userId: string, now?: Date): Promise<boolean> {
    const s = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { linkedinApplyEnabled: true, linkedinHoldUntil: true } });
    return !!s?.linkedinApplyEnabled && !(now && s.linkedinHoldUntil && s.linkedinHoldUntil > now);
  }

  /** The user ticked these: skills their profile lists and their resume did not. */
  async addSkills(userId: string, site: ProfileSite, wanted: string[]): Promise<SiteProfileDto> {
    const row = await this.prisma.siteProfile.findUnique({ where: { userId_site: { userId, site } }, select: { skills: true } });
    const add = [...new Set(wanted)].filter((s) => row?.skills.includes(s));
    if (!add.length) throw new BadRequestException('Those skills are not on your profile.');
    const resume = await this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { id: true, contentJson: true } });
    const content = asJsonObject(resume?.contentJson);
    if (!resume || !content) throw new BadRequestException('Add your resume first.');
    const has = Array.isArray(content.skills) ? content.skills : [];
    const known = new Set(has.map((s) => String(s).toLowerCase()));
    await this.prisma.resume.update({
      where: { id: resume.id },
      data: { contentJson: { ...content, skills: [...has, ...add.filter((s) => !known.has(s.toLowerCase()))] } as Prisma.InputJsonObject },
    });
    return this.get(userId, site);
  }
}
