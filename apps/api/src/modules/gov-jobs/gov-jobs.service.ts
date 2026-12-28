import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GovJob, Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { ATS_USER_AGENT, atsFetchJson, atsFetchText } from '../ats/ats-http';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AddGovJobDto, GovJobDto, GovJobsDto, GovQueueDto, GovStatus } from './dto/gov-job.dto';
import { parseNotice, type NoticeFacts } from './notice-facts';
import { OFFICIAL_SITES, checkLink } from './official-sites';
import {
  BARC, BHEL, IBPS, ISRO, OWN_NOTICES, RRC_NWR, RRC_SR, RRC_WR, UPPSC,
  type Opening, noticeFor, parseBarc, parseBhel, parseIbps, parseIbpsRegistration, parseIsro, parseRrcNwr, parseRrcSr, parseRrcWr, parseSsc, parseUppsc, postName, sscNotices,
} from './sources';
import { UPSC_ADVERTS, UPSC_APPLY, UPSC_EXAMS, UPSC_FEED, indiaTime, parseAdvert, parseExams, parseFeed, pdfText } from './upsc';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const SYNC_JOB = 'gov-jobs-read';
const jobName = (source: string) => (source === 'upsc' ? SYNC_JOB : `gov-read:${source}`);
/** An opening whose list gives no last date is shown this long after it was published. */
const UNDATED_FOR = 45 * DAY;
const MAX_PDF = 15 * 1024 * 1024;
const REMIND_AT = [1, 3, 7];

/**
 * UPSC's website refuses our reader (HTTP 403 to its name, 2026-12-24), so it stays off until UPSC agrees. Do not rename
 * the reader or route around the refusal. Until then users open the notice themselves and add the PDF.
 */
const mayReadUpsc = () => process.env.UPSC_READ_ALLOWED === 'true';

const page = (url: string) => atsFetchText(url, { accept: 'text/html', timeoutMs: 30_000 });

/** A dropped connection is tried again after half an hour. A refusal, or a list we read in part, waits as long as a good read. */
const waitAfter = (last: { ok: boolean | null; error: string | null }) =>
  // A minute less, or a run that starts a moment early on the clock would wait for the next one.
  (last.ok === false && !/HTTP 4\d\d|^could not read |^no dates in /.test(last.error ?? '') ? HOUR / 2 : 6 * HOUR) - 60_000;

type NewGovJob = Omit<Prisma.GovJobUncheckedCreateInput, 'id' | 'source' | 'sourceRef' | 'checkedAt'> & { source?: string };

@Injectable()
export class GovJobsService {
  private readonly logger = new Logger(GovJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- for the user

  /** Everything still open, and everything this user saved. */
  async list(userId: string, now = new Date()): Promise<GovJobsDto> {
    const sources = OFFICIAL_SITES.map((s) => s.source).filter((s): s is string => !!s && (s !== 'upsc' || mayReadUpsc()));
    const [rows, runs, seen] = await Promise.all([
      this.prisma.govJob.findMany({
        where: {
          AND: [
            { OR: [{ ownerId: null }, { ownerId: userId }] },
            {
              OR: [
                { closesAt: { gt: now } },
                { saves: { some: { userId } } },
                // No last date on the list: only while the recruiter still lists it, and not for ever.
                { closesAt: null, ownerId: null, opensAt: { gt: new Date(now.getTime() - UNDATED_FOR) }, checkedAt: { gt: new Date(now.getTime() - 3 * DAY) } },
              ],
            },
          ],
        },
        include: { saves: { where: { userId }, select: { status: true } } },
        orderBy: [{ closesAt: { sort: 'asc', nulls: 'last' } }, { title: 'asc' }],
        take: 500,
      }),
      this.prisma.scheduledJob.findMany({ where: { name: { in: sources.map(jobName) } } }),
      this.prisma.govJob.groupBy({ by: ['source'], where: { ownerId: null }, _max: { checkedAt: true } }),
    ]);
const sites = OFFICIAL_SITES.map(({ source, why, ...site }) => {
      const reads = source !== null && sources.includes(source);
      const run = reads ? runs.find((r) => r.name === jobName(source)) : undefined;
      const kept = reads ? (seen.find((r) => r.source === source)?._max.checkedAt ?? null) : null;
      const undated = run?.ok === false && !!run.error?.startsWith('no dates in ');
      const readAt = run?.ok || undated ? run!.finishedAt : kept;
      const partly = !!run && !!kept && kept >= run.startedAt;
      const late = run?.ok !== false ? null : undated ? 'Some of its notices give no dates we can read, so they are not shown. Check the site itself.' : partly ? 'Some of its notices could not be opened, so details may be missing.' : 'We could not read its list last time. Check the site itself.';
      return { ...site, listed: reads && !!readAt, readAt, note: late ?? (!reads ? (why ?? null) : readAt && !rows.some((j) => j.source === source && !j.ownerId) ? 'Nothing open right now.' : null) };
    });
    const readAt = sites.reduce<Date | null>((latest, s) => (s.readAt && (!latest || s.readAt > latest) ? s.readAt : latest), null);
    return { jobs: rows.map(({ saves, ...job }) => toDto(job, saves[0]?.status ?? null)), sites, readAt };
  }

  /** Open government jobs queued for extension auto-apply: saved/applying first, else top open official jobs. */
  async queue(userId: string, now = new Date()): Promise<GovQueueDto> {
    const { jobs } = await this.list(userId, now);
    const eligible = jobs.filter((j) => j.status !== 'applied' && /^https:\/\//i.test(j.applyUrl) && checkLink(j.applyUrl).official && (!j.closesAt || j.closesAt > now));
    const saved = eligible.filter((j) => j.status === 'saved' || j.status === 'applying');
    const chosen = (saved.length ? saved : eligible).slice(0, 25);
    return {
      savedOnly: saved.length > 0,
      savedCount: saved.length,
      openCount: eligible.length,
      jobs: chosen.map((j) => ({
        id: j.id,
        title: j.title,
        recruiter: j.recruiter,
        applyUrl: j.applyUrl,
        closesAt: j.closesAt,
        status: j.status,
        feeRupees: j.feeRupees,
      })),
    };
  }

  checkLink = checkLink;

  /** A notice the user found themselves. Only official addresses are taken. */
  async add(userId: string, dto: AddGovJobDto): Promise<GovJobDto> {
    const check = checkLink(dto.url);
    if (!check.official) throw new BadRequestException(check.reason);
    const url = new URL(/^https?:/i.test(dto.url.trim()) ? dto.url.trim() : `https://${dto.url.trim()}`).toString();
    const closes = dto.closesOn ? dto.closesOn.slice(0, 10).split('-').map(Number) : null;
    const closesAt = closes ? indiaTime(closes[0], closes[1], closes[2], 23, 59) : null;
    const facts = { title: dto.title.trim(), recruiter: dto.recruiter?.trim() || check.host, closesAt, checkedAt: new Date() };
    const job = await this.prisma.govJob.upsert({
      where: { sourceRef: `user:${userId}:${url}` },
      create: { ...facts, source: 'user', sourceRef: `user:${userId}:${url}`, ownerId: userId, kind: 'post', noticeUrl: url, applyUrl: url },
      update: facts,
    });
    await this.setStatus(userId, job.id, 'saved');
    return toDto(job, 'saved');
  }

  /** Reads a UPSC advertisement the user downloaded and saves its posts for them. The file itself is not kept. */
  async addNotice(userId: string, file: Buffer | undefined): Promise<GovJobDto[]> {
    if (file?.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('Choose the notice as a PDF.');
    const text = await pdfText(file).catch(() => '');
    const { posts, opensAt, closesAt, feeRupees, feeExempt } = parseAdvert(text);
    if (!/UNION PUBLIC SERVICE COMMISSION/i.test(text) || !closesAt || !posts.length) {
      throw new BadRequestException('We could not read posts and a closing date from this file. This works with UPSC’s English recruitment advertisements. For other notices, paste the link instead.');
    }
    const no = /ADVERTISEMENT NO\.? ?(\d{1,3})\s*\/\s*(20\d{2})/i.exec(text);
    const saved: GovJobDto[] = [];
    for (const p of posts) {
      const sourceRef = `user:${userId}:upsc:${p.number}`;
      const facts = {
        title: p.title, organisation: p.organisation, vacancies: p.vacancies, payLevel: p.payLevel, qualifications: p.qualifications,
        ageLimits: p.ageLimits ? { ...p.ageLimits } : Prisma.DbNull, noticeNo: no ? `${+no[1]}/${no[2]}` : null, opensAt, closesAt, feeRupees, feeExempt,
        recruiter: 'UPSC', noticeUrl: UPSC_ADVERTS, applyUrl: UPSC_APPLY, checkedAt: new Date(),
      };
      const job = await this.prisma.govJob.upsert({ where: { sourceRef }, create: { ...facts, source: 'user', sourceRef, ownerId: userId, kind: 'post' }, update: facts });
      await this.setStatus(userId, job.id, 'saved');
      saved.push(toDto(job, 'saved'));
    }
    return saved;
  }

  async setStatus(userId: string, govJobId: string, status: GovStatus | 'none'): Promise<void> {
    const job = await this.prisma.govJob.findFirst({ where: { id: govJobId, OR: [{ ownerId: null }, { ownerId: userId }] }, select: { ownerId: true } });
    if (!job) throw new NotFoundException('Job not found');
    if (status !== 'none') {
      await this.prisma.govJobSave.upsert({
        where: { userId_govJobId: { userId, govJobId } },
        create: { userId, govJobId, status },
        update: { status },
      });
    } else if (job.ownerId) {
      await this.prisma.govJob.deleteMany({ where: { id: govJobId, ownerId: userId } }); // their own entry goes with it
    } else {
      await this.prisma.govJobSave.deleteMany({ where: { userId, govJobId } });
    }
  }

  // ---------------------------------------------------------------- reading official lists

  /** Each list every six hours, sooner when the connection failed. Checked often, so a computer that was asleep catches up. */
  @Cron('*/10 * * * *')
  async readOnSchedule(now = new Date()): Promise<string[]> {
    const read: string[] = [];
    const readers: Record<string, () => Promise<number>> = { ...this.readers, ...(mayReadUpsc() ? { upsc: () => this.readUpsc() } : {}) };
    for (const [source, reader] of Object.entries(readers)) {
      const last = await this.prisma.scheduledJob.findUnique({ where: { name: jobName(source) } });
      if (last && now.getTime() - last.startedAt.getTime() < waitAfter(last)) continue;
      if ((await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, jobName(source), 9 * 60, reader)) !== null) read.push(source);
    }
    return read;
  }

  /** The recruiters' own public lists. Add one only after reading its terms, and note them in official-sites.ts. */
  private readonly readers: Record<string, () => Promise<number>> = {
    ibps: () => this.readIbps(),
    isro: async () => this.keepOpenings('isro', parseIsro(await page(ISRO))),
    barc: async () => this.keepOpenings('barc', parseBarc(await page(BARC))),
    'rrc-wr': async () => this.keepOpenings('rrc-wr', parseRrcWr(await page(RRC_WR), new Date())),
    'rrc-sr': async () => this.keepOpenings('rrc-sr', parseRrcSr(await page(RRC_SR))),
    'rrc-nwr': async () => this.keepOpenings('rrc-nwr', parseRrcNwr(await page(RRC_NWR), new Date())),
    bhel: async () => this.keepOpenings('bhel', parseBhel(await page(BHEL))),
    ssc: () => this.readSsc(),
    uppsc: async () => this.keepOpenings('uppsc', parseUppsc(await page(UPPSC))),
  };

  /** IBPS lists what is running; each one's dates are on its registration page. */
  private async readIbps(): Promise<number> {
    const openings: Opening[] = [];
    const unread: string[] = [];
    const theirs = new Map<string, string | null>();
    for (const l of parseIbps(await page(IBPS))) {
      const reg = await page(l.url).then(parseIbpsRegistration, (err: Error) => {
        unread.push(`${l.url} (${err.message})`);
        return null;
      });
      const own = OWN_NOTICES[l.name];
      if (own && !own.refuses && !theirs.has(own.page)) {
        theirs.set(own.page, await page(own.page).catch((err: Error) => {
          unread.push(`${own.page} (${err.message})`);
          return null;
        }));
      }
      const notice = own ? noticeFor(theirs.get(own.page) ?? '', own.page, l.url) : null;
      openings.push({
        ref: l.url, title: postName(reg?.title ?? l.post), recruiter: l.name, organisation: null, sector: l.sector, noticeNo: reg?.noticeNo ?? null,
        opensAt: reg?.opensAt ?? l.opensAt, closesAt: reg?.closesAt ?? null, noticeUrl: notice?.url ?? (own?.refuses ? own.page : l.url), applyUrl: l.url, pdfUrl: own?.scans ? null : (notice?.url ?? null), departmental: notice?.departmental ?? false,
      });
    }
    return this.keepOpenings('ibps', openings, unread);
  }

  /** SSC takes applications for about a month, so notices from the last 45 days are enough. */
  private async readSsc(now = new Date()): Promise<number> {
    const openings: Opening[] = [];
    for (let pageNo = 1; pageNo <= 8; pageNo++) {
      const read = parseSsc(await atsFetchJson(sscNotices(pageNo), { timeoutMs: 30_000 }));
      openings.push(...read.openings.filter((o) => !openings.some((known) => known.ref === o.ref)));
      if (!read.oldest || now.getTime() - read.oldest.getTime() > UNDATED_FOR) break;
    }
    return this.keepOpenings('ssc', openings, [], now);
  }

  private readNotice = async (url: string): Promise<NoticeFacts> => parseNotice(await pdfText(await fetchPdf(url)));

  /** Saves what a list says, adding what the notice itself says about age, fee and qualification when it can be read. */
  async keepOpenings(source: string, openings: Opening[], unread: string[] = [], now = new Date()): Promise<number> {
    let kept = 0;
    const undated: string[] = [];
    for (const { ref, pdfUrl, change, ...o } of openings) {
      let facts: NoticeFacts | null = null;
      if (pdfUrl && !(o.closesAt && o.closesAt < now)) {
        facts = await this.readNotice(pdfUrl).catch((err: Error) => {
          unread.push(`${pdfUrl} (${err.message})`);
          return null;
        });
        if (!facts) {
          // Keep what an earlier read found in the notice; still show a new opening the list itself dates.
          const known = await this.prisma.govJob.updateMany({ where: { sourceRef: `${source}:${ref}` }, data: { checkedAt: now, ...(o.closesAt ? { closesAt: o.closesAt } : {}) } });
          if (known.count || !o.closesAt) continue;
        }
      }
      let closesAt = o.closesAt ?? facts?.closesAt ?? null;
      if (change) {
        const later = change.url ? await this.readNotice(change.url).then((f) => f.closesAt).catch((err: Error) => {
          unread.push(`${change.url} (${err.message})`);
          return null;
        }) : null;
        closesAt = later ?? (change.extended ? null : closesAt); // the first date no longer holds, so say none
      }
      const opensAt = o.opensAt ?? facts?.opensAt ?? null;
      if (pdfUrl && !closesAt && !opensAt) undated.push(pdfUrl);
      if (closesAt && closesAt < now) {
        // We may be showing it still, with a later last date or none.
        await this.prisma.govJob.updateMany({ where: { sourceRef: `${source}:${ref}` }, data: { closesAt } });
        continue;
      }
      if (!closesAt && !opensAt) continue;
      await this.keep(`${source}:${ref}`, now, {
        ...o, source, kind: 'post', closesAt, opensAt, noticeNo: o.noticeNo ?? facts?.noticeNo ?? null,
        vacancies: facts?.vacancies ?? null, qualifications: facts?.qualifications ?? [], feeRupees: facts?.feeRupees ?? null, feeExempt: facts?.feeExempt ?? null,
        ageLimits: facts?.ageLimits ? { ...facts.ageLimits } : Prisma.DbNull,
      });
      kept++;
    }
    if (unread.length) throw new Error(`could not read ${unread.join(', ')}`);
    if (undated.length) throw new Error(`no dates in ${undated.join(', ')}`);
    return kept;
  }

  /** Reads UPSC's feed, new advertisements and examinations. A part that cannot be read leaves what we have alone. */
  async readUpsc(now = new Date()): Promise<number> {
    const problems: string[] = [];
    let found = 0;
    try {
      found += await this.readAdverts(now);
    } catch (err) {
      problems.push(`advertisements: ${(err as Error).message}`);
    }
    try {
      const exams = parseExams(await atsFetchText(UPSC_EXAMS, { accept: 'text/html' }));
      if (!exams.length) throw new Error('the page has no examinations table');
      for (const e of exams) {
        await this.keep(`upsc:exam:${e.slug}`, now, {
          kind: 'exam', title: e.title, recruiter: 'UPSC', noticeNo: e.noticeNo, examDate: e.examDate, closesAt: e.closesAt,
          departmental: e.departmental, noticeUrl: e.url, applyUrl: UPSC_APPLY,
        });
      }
      found += exams.length;
    } catch (err) {
      problems.push(`examinations: ${(err as Error).message}`);
    }
    if (problems.length) throw new Error(problems.join('; '));
    return found;
  }

  private async readAdverts(now: Date): Promise<number> {
    const feed = parseFeed(await atsFetchText(UPSC_FEED, { accept: 'application/rss+xml' }));
    if (!feed.length) throw new Error('the feed is empty');
    let found = 0;
    const unread: string[] = [];
    for (const { noticeNo, url } of feed) {
      try {
        found += await this.readAdvert(noticeNo, url, now);
      } catch (err) {
        unread.push(`${noticeNo} (${(err as Error).message})`); // the others are still worth having
      }
    }
    if (unread.length) throw new Error(`could not read ${unread.join(', ')}`);
    return found;
  }

  private async readAdvert(noticeNo: string, url: string, now: Date): Promise<number> {
    const { posts, opensAt, closesAt, feeRupees, feeExempt } = parseAdvert(await pdfText(await fetchPdf(url)));
    // Never guess: without a closing date and posts we could read, the notice is left out and reported.
    if (!closesAt || !posts.length) throw new Error('no posts or closing date found');
    for (const p of posts) {
      await this.keep(`upsc:post:${p.number}`, now, {
        kind: 'post', recruiter: 'UPSC', noticeNo, opensAt, closesAt, feeRupees, feeExempt, noticeUrl: url, applyUrl: UPSC_APPLY,
        title: p.title, organisation: p.organisation, vacancies: p.vacancies, payLevel: p.payLevel,
        ageLimits: p.ageLimits ? { ...p.ageLimits } : Prisma.DbNull, qualifications: p.qualifications,
      });
    }
    return posts.length;
  }

  private async keep(sourceRef: string, checkedAt: Date, facts: NewGovJob) {
    const before = await this.prisma.govJob.findUnique({ where: { sourceRef }, select: { id: true, closesAt: true } });
    await this.prisma.govJob.upsert({ where: { sourceRef }, create: { source: 'upsc', ...facts, sourceRef, checkedAt }, update: { ...facts, checkedAt } });
    // A new last date (often an extension) starts the reminders again.
    if (before && before.closesAt?.getTime() !== (facts.closesAt as Date | null)?.getTime()) {
      await this.prisma.govJobSave.updateMany({ where: { govJobId: before.id }, data: { remindedDays: null } });
    }
  }

  // ---------------------------------------------------------------- reminders

  @Cron('0 9 * * *', { timeZone: 'Asia/Kolkata' })
  async remindOnSchedule(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'gov-jobs-remind', 20 * 3600, () => this.remind());
  }

  /** Seven days, three days and one day before a saved job closes, unless the user has applied. */
  async remind(now = new Date()): Promise<number> {
    const due = await this.prisma.govJobSave.findMany({
      where: { status: { not: 'applied' }, govJob: { closesAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY) } } },
      include: { govJob: true },
    });
    let sent = 0;
    for (const s of due) {
      const left = Math.ceil((s.govJob.closesAt!.getTime() - now.getTime()) / DAY);
      const step = REMIND_AT.find((d) => left <= d)!;
      if (s.remindedDays !== null && s.remindedDays <= step) continue;
      await this.prisma.govJobSave.update({ where: { userId_govJobId: { userId: s.userId, govJobId: s.govJobId } }, data: { remindedDays: step } });
      const when = s.govJob.closesAt!.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
      await this.notifications.notify(s.userId, {
        kind: 'info', title: `${s.govJob.title} closes ${left <= 1 ? 'within a day' : `in ${left} days`}`,
        body: `Last date: ${when}, India time. Official sites slow down on the last day, so apply early.`, link: '/gov-jobs?tab=mine', urgent: left <= 1,
      });
      sent++;
    }
    return sent;
  }
}

function toDto(job: GovJob, status: string | null): GovJobDto {
  const { sourceRef: _ref, ownerId: _owner, createdAt: _created, ageLimits, ...rest } = job;
  return { ...rest, ageLimits: ageLimits as unknown as GovJobDto['ageLimits'], status };
}

async function fetchPdf(url: string): Promise<Uint8Array> {
  let current = url;
  let res: Response | null = null;
  // State Bank of India's server can take over a minute for one notice; share one budget across hops.
  const signal = AbortSignal.timeout(180_000);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublicHttpUrl(current);
    res = await fetch(current, { redirect: 'manual', signal, headers: { 'User-Agent': ATS_USER_AGENT, Accept: 'application/pdf' } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!loc) throw new Error(`Redirect without location for ${current}`);
      current = new URL(loc, current).toString();
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    await res?.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${res?.status ?? 'redirect'} for ${url}`);
  }
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_PDF) throw new Error(`PDF exceeds size limit: ${url}`);
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PDF) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`PDF exceeds size limit: ${url}`);
      }
      chunks.push(value);
    }
  }
  const data = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { data.set(c, offset); offset += c.byteLength; }
  if (data.length < 5 || Buffer.from(data.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new Error(`not a usable PDF: ${url}`);
  return data;
}
