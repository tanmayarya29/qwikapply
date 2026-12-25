import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { POST_PLATFORM } from '../../common/manual-apply';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { companyKeys } from '../linkedin-connections/company-names';
import { publishedAddresses } from '../recruiter-emails/addresses';
import type { UpdateOutreachDto } from './dto/outreach.dto';
import { draftFor, limitFor, OUTREACH_KINDS, type OutreachFacts, type OutreachKind, sharedSkills } from './outreach-text';

const DAY = 86_400_000;
/** Enough to act on in a day, few enough to be personal. */
export const DAILY_JOBS_PER_USER = 5;
const MIN_SCORE = 70;
/** After messages about one company, other jobs there wait this long, so the same people are not written to twice. */
const COMPANY_REST_DAYS = 30;
/** Reaching out still helps in these. */
const OPEN_STATUSES = ['matched', 'needs_input', 'submitted', 'applied', 'screening'];
const APPLIED = ['submitted', 'applied', 'screening', 'interviewing'];

const WITH_JOB = {
  application: {
    select: { status: true, matchScore: true, matchReason: true, job: { select: { title: true, url: true, platform: true, description: true, company: { select: { name: true } } } } },
  },
} as const;

/**
 * Drafts referral and connection requests from the posting and the user's resume. Nothing here sends anything: the user
 * copies the text, sends it personally and marks it as sent.
 */
@Injectable()
export class OutreachService {
  private readonly logger = new Logger(OutreachService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  async list(userId: string, applicationId?: string) {
    const rows = await this.prisma.outreachMessage.findMany({
      where: {
        userId,
        ...(applicationId ? { applicationId } : { status: { not: 'dismissed' }, application: { archivedAt: null } }),
      },
      orderBy: [{ createdAt: 'desc' }, { kind: 'asc' }],
      take: 150,
      include: WITH_JOB,
    });
    return this.upToDate(userId, rows);
  }

  /** Returns the draft for this application, writing it the first time. */
  async create(userId: string, applicationId: string, kind: OutreachKind) {
    const text = draftFor(kind, await this.factsFor(userId, applicationId));
    const row = await this.prisma.outreachMessage.upsert({
      where: { applicationId_kind: { applicationId, kind } },
      create: { userId, applicationId, kind, text },
      update: {},
      include: WITH_JOB,
    });
    return shape(row);
  }

  /** A draft nobody edited still says "planning to apply" after the user applied. That one is rewritten. */
  private async upToDate(userId: string, rows: any[]) {
    const stale = rows.filter((r) => r.status === 'draft' && APPLIED.includes(r.application.status));
    const [skills, name] = stale.length ? await this.aboutUser(userId) : [[], null];
    const fresh = new Map<string, string>();
    for (const r of stale) {
      const now = facts(r.application, skills, name);
      const text = draftFor(r.kind, now);
      if (r.text !== text && r.text === draftFor(r.kind, { ...now, applied: false })) fresh.set(r.id, text);
    }
    for (const [id, text] of fresh) await this.prisma.outreachMessage.updateMany({ where: { id, status: 'draft' }, data: { text } });
    return rows.map((r) => shape(fresh.has(r.id) ? { ...r, text: fresh.get(r.id) } : r));
  }

  /** What a message about this application may say. */
  async factsFor(userId: string, applicationId: string): Promise<OutreachFacts> {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: { status: true, job: { select: { title: true, url: true, platform: true, description: true, company: { select: { name: true } } } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    const [skills, name] = await this.aboutUser(userId);
    return facts(app, skills, name);
  }

  async update(userId: string, id: string, dto: UpdateOutreachDto) {
    const row = await this.prisma.outreachMessage.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Message not found');
    const limit = limitFor(row.kind as OutreachKind);
    if (dto.text !== undefined && dto.text.length > limit) throw new BadRequestException(`Keep it to ${limit} characters`);
    const nowSent = dto.status === 'sent' && row.status !== 'sent';
    const updated = await this.prisma.outreachMessage.update({
      where: { id },
      data: {
        ...(dto.text !== undefined ? { text: dto.text } : {}),
        ...(dto.status ? { status: dto.status } : {}),
        ...(nowSent && !row.sentAt ? { sentAt: new Date() } : {}),
        ...(dto.status === 'draft' ? { sentAt: null } : {}),
      },
      include: WITH_JOB,
    });
    if (nowSent) {
      await this.prisma.applicationTimeline.create({
        data: {
          applicationId: row.applicationId,
          status: 'OUTREACH',
          details: SENT_NOTE[row.kind as OutreachKind],
          automated: false,
        },
      });
    }
    return shape(updated);
  }

  /**
   * Once a day, from 06:30 in the server's time zone: drafts for each user's best new matches and latest applications.
   * It tries every hour, so a computer that was asleep in the morning still gets them; the lock keeps it to one run.
   */
  @Cron('30 6-21 * * *')
  async draftDaily(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'outreach-daily', 20 * 3600, () => this.runDaily(new Date()));
  }

  async runDaily(now: Date): Promise<number> {
    const users = await this.prisma.resume.findMany({ where: { type: 'master' }, distinct: ['userId'], select: { userId: true } });
    const paused = await usersWhoPaused(this.prisma, 'linkedin');
    let drafted = 0;
    for (const { userId } of users) {
      if (paused.has(userId)) continue;
      try {
        drafted += await this.draftForUser(userId, now);
      } catch (err: any) {
        this.logger.error(`Outreach drafts failed for user ${userId}: ${err.message}`);
      }
    }
    return drafted;
  }

  private async draftForUser(userId: string, now: Date): Promise<number> {
    const since = new Date(now.getTime() - 2 * DAY);
    const best = await this.prisma.application.findMany({
      where: {
        userId,
        archivedAt: null,
        status: { in: OPEN_STATUSES },
        matchScore: { gte: MIN_SCORE },
        job: { isActive: true },
        outreach: { none: {} },
        OR: [{ createdAt: { gte: since } }, { appliedAt: { gte: since } }],
      },
      orderBy: [{ matchScore: 'desc' }, { id: 'asc' }],
      take: DAILY_JOBS_PER_USER * 10,
      select: { id: true, status: true, job: { select: { title: true, url: true, platform: true, description: true, company: { select: { name: true } } } } },
    });
    if (!best.length) return 0;
    const lately = await this.prisma.outreachMessage.findMany({
      where: { userId, status: { not: 'dismissed' }, createdAt: { gte: new Date(now.getTime() - COMPANY_REST_DAYS * DAY) } },
      distinct: ['applicationId'],
      select: { application: { select: { job: { select: { company: { select: { name: true } } } } } } },
    });
    const companyOf = (a: { job: { company: { name: string } } }) => companyKeys(a.job.company.name)?.key ?? a.job.company.name;
    const taken = new Set(lately.map((m) => companyOf(m.application)));
    const apps = (await this.knownFirst(userId, best)).filter((a) => !taken.has(companyOf(a)) && taken.add(companyOf(a))).slice(0, DAILY_JOBS_PER_USER);
    if (!apps.length) return 0;
    const [skills, name] = await this.aboutUser(userId);
    const { count } = await this.prisma.outreachMessage.createMany({
      data: apps.flatMap((app) => OUTREACH_KINDS.map((kind) => ({ userId, applicationId: app.id, kind, text: draftFor(kind, facts(app, skills, name)) }))),
      skipDuplicates: true,
    });
    return count;
  }

  /** Someone the user already knows is the best person to ask, so those companies go first. Otherwise the order stays. */
  private async knownFirst<T extends AppForDraft>(userId: string, apps: T[]): Promise<T[]> {
    const keyOf = (a: T) => companyKeys(a.job.company.name)?.key;
    const wanted = [...new Set(apps.map(keyOf))].filter((k): k is string => !!k);
    const known = await this.prisma.linkedInConnection.findMany({ where: { userId, companyKey: { in: wanted } }, distinct: ['companyKey'], select: { companyKey: true } });
    const has = new Set(known.map((k) => k.companyKey));
    const rank = (a: T) => Number(has.has(keyOf(a) ?? null));
    return [...apps].sort((a, b) => rank(b) - rank(a));
  }

  private async aboutUser(userId: string): Promise<[string[], string | null]> {
    const [resume, user] = await Promise.all([
      this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ]);
    const content = resume?.contentJson as { skills?: unknown } | null | undefined;
    return [flattenSkills(content?.skills), user?.name?.trim() || null];
  }
}

const SENT_NOTE: Record<OutreachKind, string> = {
  connection: 'You sent a connection request',
  referral: 'You asked for a referral',
  fit: 'You wrote to the hiring team',
};

/** A saved post's address ends in a mark that keeps each user's copy apart. */
const plainUrl = (job: { url: string; platform: string }) => (job.platform === POST_PLATFORM ? job.url.replace(/#.*$/, '') : job.url);

/** Skills are stored as a list, or as lists grouped by kind. */
export function flattenSkills(skills: unknown): string[] {
  if (typeof skills === 'string') return [skills];
  if (Array.isArray(skills)) return skills.flatMap(flattenSkills);
  if (skills && typeof skills === 'object') return Object.values(skills).flatMap(flattenSkills);
  return [];
}

type AppForDraft = { status: string; job: { title: string; url: string; platform: string; description: string; company: { name: string } } };
const facts = (app: AppForDraft, skills: string[], name: string | null): OutreachFacts => ({
  name,
  jobTitle: app.job.title,
  company: app.job.company.name,
  jobUrl: plainUrl(app.job),
  sharedSkills: sharedSkills(skills, app.job.description),
  applied: APPLIED.includes(app.status),
  fromPost: app.job.platform === POST_PLATFORM,
});

function shape(row: any) {
  const { application, userId: _userId, updatedAt: _updatedAt, ...rest } = row;
  const { matchScore, matchReason, job } = application;
  return {
    ...rest,
    maxLength: limitFor(row.kind),
    job: {
      title: job.title,
      url: plainUrl(job),
      company: job.company.name,
      matchScore,
      matchReason,
      fromPost: job.platform === POST_PLATFORM,
      hiringEmail: publishedAddresses(job.description)[0]?.email ?? null,
    },
  };
}
