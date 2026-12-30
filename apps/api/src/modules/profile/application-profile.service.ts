import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { firstRead } from '../../common/first-read';
import { isUserOnly } from '../../common/form-rules/user-only';
import { PrismaService } from '../prisma/prisma.service';
import { asJsonObject } from '../matching/matching.logic';
import { countryOf, isCountry, isRegion } from '../resumes/places';
import { statedYears } from '../resumes/resume-text-parser';
import { readPdf } from '../resumes/resume-file-text';
import { MIN_PROFILE_TEXT, checkProfile } from './profile-check';
import { currencyFor, isTimeZone, rolesFromResume } from './auto-setup';
import type { SetupResultDto } from './dto/profile-response.dto';
import { ProfileCheckDto, UpdateApplicationProfileDto } from './dto/profile.dto';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const OPEN_END = /^(present|current|currently working|now|ongoing|today|till date|till now|to date)$/;

/** Parse "Jan 2020", "January 2020", "2020-03", "03/2020", "2020". "Present"/"Current" -> now. */
export function parseResumeDate(raw: unknown, now: Date): Date | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (OPEN_END.test(s)) return now;
  let m = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, 1));
  m = s.match(/^(\d{1,2})[/.](\d{4})$/);
  if (m) return new Date(Date.UTC(+m[2], +m[1] - 1, 1));
  // "Jan 2020", "15 June 2021", "Sept. '21", "Jan-2020"
  m = s.match(/^(?:\d{1,2}(?:st|nd|rd|th)?\s+)?([a-z]{3})[a-z]*\.?[,\s-]*['’]?(\d{4}|\d{2})$/);
  if (m && MONTHS.includes(m[1])) return new Date(Date.UTC(m[2].length === 2 ? 2000 + +m[2] : +m[2], MONTHS.indexOf(m[1]), 1));
  m = s.match(/^(\d{4})$/);
  if (m) return new Date(Date.UTC(+m[1], 0, 1));
  return null;
}

/** Whole years worked, counting overlapping jobs once and gaps not at all. Null when nothing is parseable. */
export function estimateYearsExperience(experience: unknown, now: Date): number | null {
  if (!Array.isArray(experience)) return null;
  const spans: [number, number][] = [];
  for (const e of experience) {
    const start = parseResumeDate(e?.startDate, now);
    if (!start) continue;
    // An empty end is a job still held; an end we cannot read adds nothing.
    const written = typeof e?.endDate === 'string' && e.endDate.trim();
    let end = parseResumeDate(e?.endDate, now) ?? (written ? start : now);
    // "to Dec 2020" includes December.
    if (written && end < now && /[a-z]{3}|[-/.]/i.test(e.endDate)) end = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 1));
    if (end > now) end = now;
    if (end > start) spans.push([start.getTime(), end.getTime()]);
  }
  if (!spans.length) return null;
  let total = 0;
  let until = 0;
  for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  const years = Math.floor(total / (365.25 * 86400000) + 0.01);
  return years <= 60 ? years : null;
}

export function splitName(name: unknown): { firstName?: string; lastName?: string } {
  if (typeof name !== 'string') return {};
  // "KIRAN DESHMUKH" is how it was set in type, not how the person writes it on a form.
  const plain = name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a, c) => a + c.toUpperCase()) : name;
  const parts = plain.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  // A middle initial ("Kiran R. Rao") is not part of the last name.
  for (let i = parts.length - 2; i > 0; i--) if (/^\p{L}\.$/u.test(parts[i])) parts.splice(i, 1);
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function splitLocation(location: unknown): { city?: string; country?: string } {
  if (typeof location !== 'string') return {};
  const parts = location.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || /^remote$/i.test(parts[0])) return {};
  const last = parts[parts.length - 1];
  const out: { city?: string; country?: string } = {};
  if (!isCountry(parts[0]) && !isRegion(parts[0])) out.city = parts[0];
  else if (/^singapore$/i.test(parts[0])) out.city = parts[0];
  // The country as written, else the one a well-known city or state is in.
  const inferred = [...parts].reverse().map(countryOf).find(Boolean);
  if (isCountry(last)) out.country = last;
  else if (inferred) out.country = inferred;
  // A trailing 2-letter token is almost certainly a US state, not a country.
  else if (parts.length >= 2 && !/^[A-Za-z]{2}$/.test(last)) out.country = last;
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const url = (v: unknown): string | undefined => {
  const s = str(v);
  if (!s) return undefined;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
};

/** Kept in `extra` as a flag, so clearing a setting later does not bring the resume's value back. */
const SETUP_DONE = 'autoSetupDone';
type SetupField = SetupResultDto['filled'][number];

@Injectable()
export class ApplicationProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the profile, creating an empty one on first read. */
  async get(userId: string) {
    return firstRead(() => this.prisma.applicationProfile.upsert({ where: { userId }, create: { userId }, update: {} }));
  }

  async update(userId: string, dto: UpdateApplicationProfileDto) {
    const { earliestStartDate, ...rest } = dto;
    const data: Record<string, unknown> = { ...rest };
    if (earliestStartDate !== undefined) data.earliestStartDate = earliestStartDate ? new Date(earliestStartDate) : null;
    if (dto.extra !== undefined) {
      // `extra` also holds boolean flags (such as lateHoursOk) that a string map must not wipe.
      const current = await this.prisma.applicationProfile.findUnique({ where: { userId }, select: { extra: true } });
      const existing = isRecord(current?.extra) ? current!.extra as Record<string, unknown> : {};
      const flags = Object.fromEntries(Object.entries(existing).filter(([, v]) => typeof v === 'boolean'));
      // Never keep a visa, legal or personal answer that arrives under a custom name.
      const kept = Object.fromEntries(Object.entries(dto.extra).filter(([k]) => !isUserOnly(k, k)));
      data.extra = { ...flags, ...kept };
    }
    return this.prisma.applicationProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }

  /** Fill only EMPTY profile fields from the master resume. Never overwrites user-entered values. */
  async prefillFromResume(userId: string, now: Date = new Date()) {
    const profile = await this.get(userId);
    const resume = await this.prisma.resume.findFirst({
      where: { userId, type: 'master' },
      orderBy: { updatedAt: 'desc' },
    });
    if (!resume) return profile;

    const content: any = asJsonObject(resume.contentJson);
    if (!content) return profile;
    const info = content?.personalInfo ?? {};
    const candidates: Record<string, unknown> = {
      ...splitName(info.name),
      email: str(info.email),
      phone: str(info.phone),
      ...splitLocation(info.location),
      linkedinUrl: url(info.linkedin),
      githubUrl: url(info.github),
      portfolioUrl: url(info.website),
      yearsExperience: statedYears(str(content?.summary) ?? '') ?? estimateYearsExperience(content?.experience, now) ?? statedYears(resume.rawText ?? '') ?? undefined,
    };

    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidates)) {
      const current = (profile as any)[k];
      if (v !== undefined && (current === null || current === undefined || current === '')) data[k] = v;
    }
    if (!Object.keys(data).length) return profile;
    return this.prisma.applicationProfile.update({ where: { userId }, data });
  }
  /**
   * Fills the settings a resume and the browser already answer, so the user has less to type: contact details, roles,
   * places, the years-of-experience limit, time zone and currency. It runs once per user, touches blank settings only,
   * and leaves out what a resume can't say: pay, notice period and moving. Returns what it filled, to show the user.
   */
  async setUpFromResume(userId: string, timezone?: string): Promise<{ filled: SetupField[] }> {
    const before = await this.get(userId);
    if (isRecord(before.extra) && before.extra[SETUP_DONE] === true) return { filled: [] };
    const resume = await this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true } });
    if (!resume) return { filled: [] };

    const profile = await this.prefillFromResume(userId);
    const filled: SetupField[] = [];
    if (profile.updatedAt.getTime() !== before.updatedAt.getTime()) filled.push('details');

    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const blank = (v: unknown) => !Array.isArray(v) || v.length === 0;
    const patch: Prisma.JobPreferenceUncheckedUpdateInput = {};
    const roles = rolesFromResume(resume.contentJson);
    if (blank(prefs?.keywords) && roles.length) { patch.keywords = roles; filled.push('roles'); }
    if (blank(prefs?.locations) && profile.country) { patch.locations = [profile.country, 'Remote']; filled.push('locations'); }
    const noLevel = blank(prefs?.experienceLevels) && !prefs?.experienceLevel && prefs?.maxYearsRequired == null;
    if (noLevel && profile.yearsExperience != null) { patch.maxYearsRequired = Math.min(15, profile.yearsExperience + 2); filled.push('experience'); }
    if (Object.keys(patch).length) {
      await this.prisma.jobPreference.upsert({
        where: { userId },
        update: patch,
        create: { keywords: [], locations: [], synonymMap: {}, platforms: [], experienceLevel: '', ...patch, userId } as Prisma.JobPreferenceUncheckedCreateInput,
      });
    }

    if (timezone && timezone !== 'UTC' && isTimeZone(timezone)) {
      await firstRead(() => this.prisma.autopilotSettings.upsert({ where: { userId }, create: { userId }, update: {} }));
      const { count } = await this.prisma.autopilotSettings.updateMany({ where: { userId, timezone: 'UTC' }, data: { timezone } });
      if (count) filled.push('timezone');
    }

    const currency = profile.salaryExpectation == null && profile.salaryCurrency === 'USD' ? currencyFor(profile.country) : null;
    const extra = { ...(isRecord(profile.extra) ? profile.extra : {}), [SETUP_DONE]: true } as Prisma.InputJsonObject;
    await this.prisma.applicationProfile.update({ where: { userId }, data: { extra, ...(currency ? { salaryCurrency: currency } : {}) } });
    return { filled };
  }

  /** Compares the user's profile on a job site with their resume. What they give is not kept. */
  async checkProfile(userId: string, dto: ProfileCheckDto, pdf?: Buffer, someSkills = false) {
    const text = pdf ? await this.profilePdf(pdf) : (dto.text ?? '');
    if (text.trim() && text.trim().length < MIN_PROFILE_TEXT) throw new BadRequestException('That’s too little to check. Copy the whole profile page and paste it.');
    const [{ contentJson, jobTexts }, profile] = await Promise.all([this.comparedWith(userId), this.prisma.applicationProfile.findUnique({ where: { userId }, select: { yearsExperience: true } })]);
    return checkProfile(dto.site, contentJson, jobTexts, text, profile?.yearsExperience ?? null, someSkills);
  }

  /** What a profile is held against: the user's resume and the jobs they matched. */
  async comparedWith(userId: string): Promise<{ contentJson: unknown; jobTexts: string[] }> {
    const [resume, apps] = await Promise.all([
      this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true } }),
      this.prisma.application.findMany({
        where: { userId, status: { not: 'skipped' } },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { job: { select: { title: true, description: true } } },
      }),
    ]);
    return { contentJson: resume?.contentJson ?? null, jobTexts: apps.map((a) => `${a.job.title}\n${a.job.description}`) };
  }

  private async profilePdf(pdf: Buffer): Promise<string> {
    if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new BadRequestException('That file isn’t a PDF.');
    const { text } = await readPdf(pdf).catch(() => {
      throw new BadRequestException('We couldn’t open that PDF. Paste the text of your profile instead.');
    });
    if (!text.trim()) throw new BadRequestException('That PDF has no text we can read. Paste the text of your profile instead.');
    return text;
  }
}
