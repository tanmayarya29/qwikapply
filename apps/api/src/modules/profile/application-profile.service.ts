import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { asJsonObject } from '../matching/matching.logic';
import { UpdateApplicationProfileDto } from './dto/profile.dto';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Parse "Jan 2020", "January 2020", "2020-03", "03/2020", "2020". "Present"/"Current" -> now. */
export function parseResumeDate(raw: unknown, now: Date): Date | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^(present|current|now|ongoing|today)$/.test(s)) return now;
  let m = s.match(/^(\d{4})-(\d{1,2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, 1));
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(Date.UTC(+m[2], +m[1] - 1, 1));
  m = s.match(/^([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/);
  if (m && MONTHS.includes(m[1])) return new Date(Date.UTC(+m[2], MONTHS.indexOf(m[1]), 1));
  m = s.match(/^(\d{4})$/);
  if (m) return new Date(Date.UTC(+m[1], 0, 1));
  return null;
}

/** Whole years from the earliest start to the latest end (or now). Null when nothing is parseable. */
export function estimateYearsExperience(experience: unknown, now: Date): number | null {
  if (!Array.isArray(experience)) return null;
  let min: Date | null = null;
  let max: Date | null = null;
  for (const e of experience) {
    const start = parseResumeDate(e?.startDate, now);
    if (!start) continue;
    const end = parseResumeDate(e?.endDate, now) ?? now;
    if (!min || start < min) min = start;
    if (!max || end > max) max = end;
  }
  if (!min || !max || max <= min) return null;
  const years = Math.floor((max.getTime() - min.getTime()) / (365.25 * 86400000));
  return years >= 0 && years <= 60 ? years : null;
}

export function splitName(name: unknown): { firstName?: string; lastName?: string } {
  if (typeof name !== 'string') return {};
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function splitLocation(location: unknown): { city?: string; country?: string } {
  if (typeof location !== 'string') return {};
  const parts = location.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || /^remote$/i.test(parts[0])) return {};
  const out: { city?: string; country?: string } = { city: parts[0] };
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    // A trailing 2-letter token is almost certainly a US state, not a country.
    if (!/^[A-Za-z]{2}$/.test(last) || /^(us|uk|uae)$/i.test(last)) out.country = last;
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const url = (v: unknown): string | undefined => {
  const s = str(v);
  if (!s) return undefined;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
};

@Injectable()
export class ApplicationProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the profile, creating an empty one on first read. */
  async get(userId: string) {
    return this.prisma.applicationProfile.upsert({ where: { userId }, create: { userId }, update: {} });
  }

  async update(userId: string, dto: UpdateApplicationProfileDto) {
    const { earliestStartDate, acknowledgePrivacyNotices, ...rest } = dto;
    const data: Record<string, unknown> = { ...rest };
    if (earliestStartDate !== undefined) data.earliestStartDate = new Date(earliestStartDate);
    if (acknowledgePrivacyNotices !== undefined || dto.extra !== undefined) {
      // `extra` also holds boolean flags (acknowledgePrivacyNotices, lateHoursOk) that a string map must not wipe.
      const current = await this.prisma.applicationProfile.findUnique({ where: { userId }, select: { extra: true } });
      const existing = isRecord(current?.extra) ? current!.extra as Record<string, unknown> : {};
      const flags = Object.fromEntries(Object.entries(existing).filter(([, v]) => typeof v === 'boolean'));
      const extra: Record<string, unknown> = { ...flags, ...(dto.extra !== undefined ? dto.extra : existing) };
      if (acknowledgePrivacyNotices !== undefined) extra.acknowledgePrivacyNotices = acknowledgePrivacyNotices;
      data.extra = extra;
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
      yearsExperience: estimateYearsExperience(content?.experience, now) ?? undefined,
    };

    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(candidates)) {
      const current = (profile as any)[k];
      if (v !== undefined && (current === null || current === undefined || current === '')) data[k] = v;
    }
    if (!Object.keys(data).length) return profile;
    return this.prisma.applicationProfile.update({ where: { userId }, data });
  }
}
