import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppStatus, KEPT_FROM_LINKEDIN } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { startOfLocalDay } from '../automation/autopilot-counters';
import { isWithinActiveWindow } from '../autopilot/autopilot-policy';
import { AutopilotService } from '../autopilot/autopilot.service';
import { companyKeys } from '../linkedin-connections/company-names';
import { connectionNote, draftFor, referralMessage } from '../outreach/outreach-text';
import { OutreachService } from '../outreach/outreach.service';
import { PrismaService } from '../prisma/prisma.service';
import { isStrictPlace } from '../recruiter-emails/rules';
import type { ReachClaimDto, ReachNoneDto, ReachResultDto } from './dto/extension.dto';
import type { ReachClaimedDto, ReachStatusDto, ReachTaskDto } from './dto/extension-response.dto';
import { EasyApplyService } from './easy-apply.service';

export type ReachKind = 'request' | 'message';
/** A few a day, far below LinkedIn's own limits: it notices accounts that write to many people. */
export const DAILY: Record<ReachKind, number> = { request: 5, message: 5 };
/** Searches a day. A free LinkedIn account gets a monthly number of them, and the user wants some for themselves. */
export const DAILY_SEARCHES = 8;
const GAP_MS = 20 * 60_000;
/** People per company, so that one team does not hear from the user again and again. */
const PER_COMPANY = 2;
const COMPANY_REST_MS = 30 * 86_400_000;
const MIN_SCORE = 70;
const APPLIED: string[] = ['submitted', 'applied', 'screening'];
/** Rows that stand for a person who was, or may have been, written to. */
const WRITTEN = ['sending', 'sent', 'unconfirmed'];
/** Rows that each took a search. */
const SEARCHED = [...WRITTEN, 'skipped', 'none'];

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const keyOf = (company: string) => companyKeys(company)?.key ?? company.toLowerCase();

/**
 * LinkedIn's own people search: F are the user's connections, S are the people their connections know. In quotes, because
 * LinkedIn otherwise "corrects" a name it does not know, and without "Inc.", which few people write in their profile.
 */
export const peopleSearch = (company: string, kind: ReachKind | 'any') =>
  `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords: `"${keyOf(company)}"`, network: JSON.stringify(kind === 'any' ? ['F', 'S'] : [kind === 'message' ? 'F' : 'S']) })}`;

/**
 * Connection requests, and referral messages to people the user is connected to, sent by the extension in the user's own
 * browser. Off until the user accepts that LinkedIn bans this. The server picks the job, writes the text and keeps the
 * limits: each person gets one request and one message at most, ever. It never contacts LinkedIn.
 */
@Injectable()
export class LinkedInReachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
    private readonly easyApply: EasyApplyService,
    private readonly outreach: OutreachService,
    private readonly audit: AuditService,
  ) {}

  async setEnabled(userId: string, enabled: boolean, acceptRisk?: boolean) {
    if (enabled && acceptRisk !== true) throw new BadRequestException('Read and accept the LinkedIn warning first');
    const settings = await this.autopilot.get(userId);
    if (enabled && !(settings.linkedinApplyEnabled && settings.linkedinConsentAt)) throw new BadRequestException('Turn on Easy Apply first');
    await this.prisma.autopilotSettings.update({ where: { userId }, data: { linkedinReachAt: enabled ? new Date() : null } });
    await this.audit.record({ userId, actor: userId, action: enabled ? AuditAction.LinkedInReachOn : AuditAction.LinkedInReachOff, target: userId });
    return this.status(userId);
  }

  async status(userId: string, now = new Date()): Promise<ReachStatusDto> {
    const settings = await this.autopilot.get(userId);
    const [today, recent] = await Promise.all([
      this.sentSince(userId, startOfLocalDay(now, settings.timezone)),
      this.prisma.linkedInReach.findMany({
        where: { userId, state: { in: ['sent', 'unconfirmed'] } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, kind: true, state: true, name: true, profileUrl: true, createdAt: true, application: { select: { job: { select: { title: true, company: { select: { name: true } } } } } } },
      }),
    ]);
    return {
      enabled: !!settings.linkedinReachAt,
      requestsToday: today.request,
      messagesToday: today.message,
      requestLimit: DAILY.request,
      messageLimit: DAILY.message,
      recent: recent.map(({ application: { job }, ...r }) => ({ ...r, name: r.name ?? '', profileUrl: r.profileUrl ?? '', jobTitle: job.title, company: job.company.name })),
    };
  }

  private async sentSince(userId: string, since: Date, db: Pick<Prisma.TransactionClient, 'linkedInReach'> = this.prisma): Promise<Record<ReachKind, number>> {
    const count = (kind: ReachKind) => db.linkedInReach.count({ where: { userId, kind, state: { in: WRITTEN }, createdAt: { gte: since } } });
    const [request, message] = await Promise.all([count('request'), count('message')]);
    return { request, message };
  }

  /** The kinds that may go out now: switched on, nothing held or paused, inside the user's hours, limits not reached. */
  private async mayNow(userId: string, now: Date, db: Pick<Prisma.TransactionClient, 'linkedInReach'> = this.prisma): Promise<ReachKind[]> {
    const settings = await this.autopilot.get(userId);
    if (!settings.linkedinReachAt || !settings.linkedinApplyEnabled || !settings.linkedinConsentAt) return [];
    if (settings.paused || settings.pausedAgents?.includes('linkedin') || !isWithinActiveWindow(settings, now)) return [];
    if (settings.linkedinHoldUntil && settings.linkedinHoldUntil > now) return [];
    if (!(await this.easyApply.getSwitch()).enabled) return [];
    if (await db.linkedInReach.count({ where: { userId, state: { in: WRITTEN }, createdAt: { gte: new Date(now.getTime() - GAP_MS) } } })) return [];
    const today = startOfLocalDay(now, settings.timezone);
    if (await db.linkedInReach.count({ where: { userId, state: { in: SEARCHED }, createdAt: { gte: today } } }).then((n) => n >= DAILY_SEARCHES)) return [];
    const sent = await this.sentSince(userId, today, db);
    // Someone the user knows is likelier to answer than a stranger.
    return (['message', 'request'] as const).filter((k) => sent[k] < DAILY[k]);
  }

  /** What to do next, or null. The browser looks for the person and asks again with claim() before anything is sent. */
  async next(userId: string, now = new Date()): Promise<ReachTaskDto | null> {
    const kinds = await this.mayNow(userId, now);
    if (!kinds.length) return null;
    const [settings, apps, past] = await Promise.all([
      this.autopilot.get(userId),
      this.prisma.application.findMany({
        where: {
          userId,
          archivedAt: null,
          job: { isActive: true },
          OR: [{ status: { in: APPLIED } }, { status: { in: [AppStatus.MATCHED, AppStatus.NEEDS_INPUT] }, matchSource: 'ai', matchScore: { gte: MIN_SCORE } }, KEPT_FROM_LINKEDIN],
        },
        orderBy: [{ appliedAt: { sort: 'desc', nulls: 'last' } }, { matchScore: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        take: 300,
        select: { id: true, job: { select: { title: true, location: true, description: true, company: { select: { name: true } } } } },
      }),
      this.prisma.linkedInReach.findMany({
        where: { userId, state: { in: SEARCHED }, createdAt: { gte: new Date(now.getTime() - COMPANY_REST_MS) } },
        select: { kind: true, state: true, application: { select: { job: { select: { company: { select: { name: true } } } } } } },
      }),
    ]);
    const done = new Map<string, number>();
    const written = new Set<string>();
    for (const r of past) {
      if (r.state !== 'none') written.add(keyOf(r.application.job.company.name));
      for (const kind of r.kind === 'any' ? ['message', 'request'] : [r.kind]) {
        const k = `${kind}:${keyOf(r.application.job.company.name)}`;
        // A search that found nobody settles it for this company, too.
        done.set(k, (done.get(k) ?? 0) + (r.state === 'none' ? PER_COMPANY : 1));
      }
    }
    const count = (kind: ReachKind, company: string) => done.get(`${kind}:${keyOf(company)}`) ?? 0;
    const open = apps
      .map(({ id, job }) => ({ id, name: job.company.name, place: `${job.location ?? ''} ${job.description ?? ''}` }))
      .filter((a) => !isExcludedCompany(settings.excludeCompanies, a.name) && !isStrictPlace(a.place, ''));
    const known = await this.prisma.linkedInReach.findMany({ where: { userId, profileUrl: { not: null } }, orderBy: { createdAt: 'desc' }, take: 1000, select: { kind: true, profileUrl: true } });
    const skip = (kind: ReachKind) => known.filter((k) => k.kind === kind).map((k) => k.profileUrl!);

    // People the user knows, from the file LinkedIn gave them: no search is needed for those.
    if (kinds.includes('message')) {
      const mine = open.filter((a) => count('message', a.name) < PER_COMPANY);
      const people = mine.length
        ? await this.prisma.linkedInConnection.findMany({ where: { userId, companyKey: { in: [...new Set(mine.map((a) => keyOf(a.name)))] }, profileUrl: { notIn: skip('message') } }, orderBy: [{ connectedOn: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }], take: 500, select: { name: true, profileUrl: true, companyKey: true } })
        : [];
      const asked = new Set(skip('message').map((u) => u.toLowerCase()));
      // The file writes the links without the last slash, the search with it.
      const link = (url: string) => `${/^https:\/\/www\.linkedin\.com\/in\/[^/?#\s]{1,200}/.exec(url)?.[0] ?? ''}/`;
      const free = people.map((p) => ({ ...p, profileUrl: link(p.profileUrl) })).filter((p) => p.profileUrl !== '/' && !asked.has(p.profileUrl.toLowerCase()));
      for (const a of mine) {
        const person = free.find((p) => p.companyKey === keyOf(a.name));
        if (person) return { kind: 'message', applicationId: a.id, company: a.name, searchUrl: person.profileUrl, skip: [], person: { name: person.name, profileUrl: person.profileUrl } };
      }
    }
    // Searches are few, so each one looks for both, and every company gets someone before any gets a second person.
    for (const most of [1, PER_COMPANY]) {
      for (const { id, name } of open) {
        if (most === 1 && written.has(keyOf(name))) continue;
        const left = kinds.filter((kind) => count(kind, name) < most);
        if (!left.length) continue;
        const both = left.length === 2;
        return { kind: left[0], applicationId: id, company: name, searchUrl: peopleSearch(name, both ? 'any' : left[0]), skip: skip(left[0]), ...(both ? { orRequest: { skip: skip('request') } } : {}) };
      }
    }
    return null;
  }

  /** Given once per person, before anything is sent, so nobody is written to twice whatever happens next. */
  async claim(userId: string, dto: ReachClaimDto, now = new Date()): Promise<ReachClaimedDto> {
    const facts = await this.outreach.factsFor(userId, dto.applicationId);
    const kind = dto.kind;
    const draft = await this.prisma.outreachMessage.findFirst({ where: { userId, applicationId: dto.applicationId, kind: kind === 'request' ? 'connection' : 'referral' }, select: { text: true } });
    const plain = [true, false].map((applied) => draftFor(kind === 'request' ? 'connection' : 'referral', { ...facts, applied }));
    // The user's own wording wins over ours.
    const text = draft && !plain.includes(draft.text) ? draft.text : kind === 'request' ? connectionNote(facts) : referralMessage(facts, { name: dto.name, otherCompany: null });
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`linkedin-reach:${userId}`}))`;
      if (!(await this.mayNow(userId, now, tx)).includes(kind)) throw new ForbiddenException('Nothing more may be sent on LinkedIn right now.');
      const row = await tx.linkedInReach.create({ data: { userId, applicationId: dto.applicationId, kind, state: 'sending', profileUrl: dto.profileUrl, name: dto.name, createdAt: now }, select: { id: true } }).catch((e: unknown) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This person has been written to before.');
        throw e;
      });
      return row.id;
    });
    return { id, text };
  }

  async report(userId: string, id: string, dto: ReachResultDto, now = new Date()) {
    const row = await this.prisma.linkedInReach.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Not found');
    const { count } = await this.prisma.linkedInReach.updateMany({ where: { id, state: 'sending' }, data: { state: dto.outcome } });
    if (!count || dto.outcome !== 'sent') return { ok: true };
    const { applicationId, kind, name, profileUrl } = row;
    await this.prisma.outreachMessage.updateMany({ where: { applicationId, kind: kind === 'request' ? 'connection' : 'referral', status: 'draft' }, data: { status: 'sent', sentAt: now } });
    if (kind === 'message' && profileUrl) await this.prisma.connectionAsk.upsert({ where: { applicationId_profileUrl: { applicationId, profileUrl } }, create: { userId, applicationId, profileUrl }, update: {} });
    await this.prisma.applicationTimeline.create({
      data: { applicationId, status: 'OUTREACH', details: kind === 'request' ? `The extension sent ${name} a connection request` : `The extension asked ${name} for a referral`, automated: true },
    });
    return { ok: true };
  }

  /** LinkedIn's search shows nobody who fits: the next company comes first next time. */
  async none(userId: string, dto: ReachNoneDto) {
    const app = await this.prisma.application.findFirst({ where: { id: dto.applicationId, userId }, select: { id: true } });
    if (!app) throw new NotFoundException('Application not found');
    await this.prisma.linkedInReach.create({ data: { userId, applicationId: app.id, kind: dto.kind, state: 'none' } });
    return { ok: true };
  }
}
