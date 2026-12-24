import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { parseJsonArray } from '../matching/matching.logic';
import { UpdatePreferencesDto } from './dto/users.dto';
import { EncryptionService } from '../../common/crypto/encryption.service';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
  ) {}

  /** Profile for API responses. Never includes the password hash. */
  async getProfile(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      omit: { password: true },
      include: {
        jobPreferences: true,
        gmailConfig: { select: { id: true, email: true, status: true, type: true } },
      },
    });
  }

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async updateProfile(id: string, data: { name?: string; phone?: string }) {
    return this.prisma.user.update({
      where: { id },
      data: { name: data.name, phone: data.phone },
      omit: { password: true },
    });
  }

  async getDashboardStats(userId: string) {
    const [total, screening, interview, offers, rejected] = await Promise.all([
      this.prisma.application.count({ where: { userId, status: { in: ['applied', 'applying', 'matched'] } } }),
      this.prisma.application.count({ where: { userId, status: 'screening' } }),
      this.prisma.application.count({ where: { userId, status: 'interview' } }),
      this.prisma.application.count({ where: { userId, status: { in: ['offer', 'offered'] } } }),
      this.prisma.application.count({ where: { userId, status: 'rejected' } }),
    ]);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayApplied = await this.prisma.application.count({
      where: { userId, createdAt: { gte: todayStart } },
    });

    const responded = screening + interview + offers + rejected;
    const responseRate = total > 0 ? Math.round((responded / total) * 100) : 0;

    return {
      applied: total,
      inReview: screening,
      interviews: interview,
      offers,
      rejected,
      responseRate,
      todayApplied,
      agentStatus: 'active' as const,
    };
  }

  async getPlatformAccounts(userId: string) {
    const accounts = await this.prisma.platformAccount.findMany({
      where: { userId },
      select: {
        id: true,
        platform: true,
        email: true,
        status: true,
        credentialsEncrypted: true,
      },
    });
    // Never return secrets; only whether credentials are stored
    return accounts.map(({ credentialsEncrypted, ...account }) => ({
      ...account,
      hasCredentials: !!credentialsEncrypted,
    }));
  }

  async addPlatformAccount(userId: string, data: { platform: string; email?: string; password?: string }) {
    const credentialsEncrypted = this.crypto.encryptJson({ email: data.email, password: data.password });
    const email = data.email ?? null;

    const account = await this.prisma.platformAccount.upsert({
      where: { userId_platform: { userId, platform: data.platform } },
      update: {
        email,
        credentialsEncrypted,
        password: null, // plaintext column is deprecated; never written
        status: 'active',
      },
      create: {
        userId,
        platform: data.platform,
        email,
        credentialsEncrypted,
        status: 'active',
      },
    });

    return {
      id: account.id,
      platform: account.platform,
      email: account.email,
      status: account.status,
      hasCredentials: true,
    };
  }

  /** Preferences in the shape the settings form uses (arrays, never null lists). */
  async getJobPreferences(userId: string) {
    const p = await this.prisma.jobPreference.findUnique({ where: { userId } });
    return toPreferencesView(p);
  }

  /** Partial update: only the fields that are sent change. */
  async updateJobPreferences(userId: string, data: UpdatePreferencesDto) {
    const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
    const clean = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))];
    const patch: Record<string, unknown> = {};
    if (data.roles !== undefined) patch.keywords = split(data.roles);
    if (data.locations !== undefined) patch.locations = split(data.locations);
    if (data.experienceLevel !== undefined) patch.experienceLevel = data.experienceLevel;
    if (data.salaryMin !== undefined) patch.salaryMin = data.salaryMin || null;
    if (data.workModes !== undefined) {
      patch.workModes = clean(data.workModes);
      // Remote as the only choice keeps the matcher's hard remote filter on.
      patch.remoteOnly = data.workModes.length === 1 && data.workModes[0] === 'remote';
    }
    if (data.remoteOnly !== undefined && data.workModes === undefined) patch.remoteOnly = data.remoteOnly;
    if (data.employmentTypes !== undefined) patch.employmentTypes = clean(data.employmentTypes);
    if (data.includeKeywords !== undefined) patch.includeKeywords = clean(data.includeKeywords);
    if (data.excludeKeywords !== undefined) patch.excludeKeywords = clean(data.excludeKeywords);
    if (data.experienceLevels !== undefined) {
      patch.experienceLevels = clean(data.experienceLevels);
      // The older single field is the fallback when the list is empty: keep it in step so clearing really clears.
      patch.experienceLevel = data.experienceLevels.length ? LEVEL_LABEL[data.experienceLevels[0]] ?? '' : '';
    }
    if (data.maxYearsRequired !== undefined) patch.maxYearsRequired = data.maxYearsRequired;
    if (data.graduationYears !== undefined) patch.graduationYears = [...new Set(data.graduationYears)].sort((a, b) => a - b);
    if (data.postedWithin !== undefined) patch.postedWithin = data.postedWithin;
    if (data.searchAllCombinations !== undefined) patch.searchAllCombinations = data.searchAllCombinations;
    if (data.abroadIfSponsored !== undefined) patch.abroadIfSponsored = data.abroadIfSponsored;
    if (data.sendLevelFilter !== undefined) patch.sendLevelFilter = data.sendLevelFilter;

    const saved = await this.prisma.jobPreference.upsert({
      where: { userId },
      update: patch,
      create: {
        keywords: [], locations: [], synonymMap: {}, platforms: [], experienceLevel: '',
        ...patch,
        userId,
      } as Prisma.JobPreferenceUncheckedCreateInput,
    });
    return toPreferencesView(saved);
  }
}

const LEVEL_LABEL: Record<string, string> = {
  internship: 'Internship', entry: 'Entry', associate: 'Associate', mid_senior: 'Mid-Senior', director: 'Director', executive: 'Executive',
};

function toPreferencesView(p: any) {
  return {
    roles: parseJsonArray(p?.keywords),
    locations: parseJsonArray(p?.locations),
    remoteOnly: !!p?.remoteOnly,
    workModes: parseJsonArray(p?.workModes),
    employmentTypes: parseJsonArray(p?.employmentTypes),
    experienceLevel: (p?.experienceLevel as string | undefined) ?? null,
    experienceLevels: parseJsonArray(p?.experienceLevels),
    maxYearsRequired: (p?.maxYearsRequired as number | null | undefined) ?? null,
    graduationYears: Array.isArray(p?.graduationYears) ? (p.graduationYears as number[]) : [],
    postedWithin: (p?.postedWithin as string | undefined) ?? 'month',
    searchAllCombinations: p?.searchAllCombinations ?? true,
    sendLevelFilter: p?.sendLevelFilter ?? true,
    abroadIfSponsored: !!p?.abroadIfSponsored,
    salaryMin: (p?.salaryMin as number | null | undefined) ?? null,
    includeKeywords: parseJsonArray(p?.includeKeywords),
    excludeKeywords: parseJsonArray(p?.excludeKeywords),
  };
}
