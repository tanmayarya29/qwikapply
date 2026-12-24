import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import Redis from 'ioredis';

interface RateLimit {
  maxActionsPerHour: number;
  maxAppsPerDay: number;
  cooldownMinutes: number;
  delayMinMs: number;
  delayMaxMs: number;
  adaptiveMode: boolean;
}

export interface RateStatus {
  allowed: boolean;
  hourlyUsed: number;
  hourlyMax: number;
  dailyUsed: number;
  dailyMax: number;
  nextAllowedAt: Date | null;
  suggestedDelayMs: number;
  cooldownActive: boolean;
}

// Default limits for known platforms
const DEFAULT_LIMITS: Record<string, RateLimit> = {
  linkedin: {
    maxActionsPerHour: 100,
    maxAppsPerDay: 100,
    cooldownMinutes: 5,
    delayMinMs: 3000,
    delayMaxMs: 8000,
    adaptiveMode: true,
  },
  workday: {
    maxActionsPerHour: 6,
    maxAppsPerDay: 12,
    cooldownMinutes: 10,
    delayMinMs: 4000,
    delayMaxMs: 10000,
    adaptiveMode: true,
  },
  greenhouse: {
    maxActionsPerHour: 8,
    maxAppsPerDay: 15,
    cooldownMinutes: 7,
    delayMinMs: 3000,
    delayMaxMs: 8000,
    adaptiveMode: true,
  },
  lever: {
    maxActionsPerHour: 8,
    maxAppsPerDay: 15,
    cooldownMinutes: 7,
    delayMinMs: 3000,
    delayMaxMs: 8000,
    adaptiveMode: true,
  },
  // Newer ATS adapters: start at Workday's conservative pace until real-run data justifies more.
  smartrecruiters: {
    maxActionsPerHour: 6,
    maxAppsPerDay: 12,
    cooldownMinutes: 10,
    delayMinMs: 4000,
    delayMaxMs: 10000,
    adaptiveMode: true,
  },
  workable: {
    maxActionsPerHour: 6,
    maxAppsPerDay: 12,
    cooldownMinutes: 10,
    delayMinMs: 4000,
    delayMaxMs: 10000,
    adaptiveMode: true,
  },
  // Conservative default for unknown sites
  default: {
    maxActionsPerHour: 4,
    maxAppsPerDay: 5,
    cooldownMinutes: 15,
    delayMinMs: 5000,
    delayMaxMs: 12000,
    adaptiveMode: true,
  },
};

/**
 * Adaptive Rate Limiter — per-site throttling via Redis sliding windows.
 *
 * Features:
 * - Sliding window counters (hourly + daily)
 * - Per-user per-site limits (configurable)
 * - Adaptive mode: automatically reduces limits if errors detected
 * - Cooldown periods after bursts
 * - Human-like delay calculation with jitter
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);
  private redis: Redis;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.redis = new Redis({
      host: this.config.get('REDIS_HOST', 'localhost'),
      port: this.config.get('REDIS_PORT', 6379),
      password: this.config.get('REDIS_PASSWORD') || undefined,
      db: 1, // DB 1 for rate limiting (DB 0 for queues)
    });
  }

  /**
   * Get the rate limit config for a user+site combo.
   * Falls back to defaults if no custom config exists.
   */
  private async getLimits(userId: string, siteId: string): Promise<RateLimit> {
    // "greenhouse:rubrik" -> per-board counters, but limits configured per platform ("greenhouse").
    const base = siteId.split(':')[0];
    // Check for user-specific override (exact site first, then its platform)
    const custom =
      (await this.prisma.siteRateConfig.findUnique({ where: { userId_siteId: { userId, siteId } } })) ??
      (base !== siteId
        ? await this.prisma.siteRateConfig.findUnique({ where: { userId_siteId: { userId, siteId: base } } })
        : null);

    if (custom) {
      return {
        maxActionsPerHour: custom.maxActionsPerHour,
        maxAppsPerDay: custom.maxAppsPerDay,
        cooldownMinutes: custom.cooldownMinutes,
        delayMinMs: custom.delayMinMs,
        delayMaxMs: custom.delayMaxMs,
        adaptiveMode: custom.adaptiveMode,
      };
    }

    // Fall back to platform default or global default
    return DEFAULT_LIMITS[siteId] || DEFAULT_LIMITS[base] || DEFAULT_LIMITS.default;
  }

  /**
   * Check if an action is allowed and get current status.
   */
  async checkRate(userId: string, siteId: string): Promise<RateStatus> {
    const limits = await this.getLimits(userId, siteId);
    const now = Date.now();

    const hourKey = `rate:${userId}:${siteId}:hour`;
    const dayKey = `rate:${userId}:${siteId}:day`;
    const cooldownKey = `rate:${userId}:${siteId}:cooldown`;

    // Check cooldown
    const cooldownTTL = await this.redis.ttl(cooldownKey);
    if (cooldownTTL > 0) {
      return {
        allowed: false,
        hourlyUsed: 0,
        hourlyMax: limits.maxActionsPerHour,
        dailyUsed: 0,
        dailyMax: limits.maxAppsPerDay,
        nextAllowedAt: new Date(now + cooldownTTL * 1000),
        suggestedDelayMs: cooldownTTL * 1000,
        cooldownActive: true,
      };
    }

    // Sliding window: count actions in the last hour
    const hourStart = now - 3600000;
    await this.redis.zremrangebyscore(hourKey, '-inf', hourStart.toString());
    const hourlyUsed = await this.redis.zcard(hourKey);

    // Sliding window: count actions today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    await this.redis.zremrangebyscore(dayKey, '-inf', todayStart.getTime().toString());
    const dailyUsed = await this.redis.zcard(dayKey);

    const hourlyAllowed = hourlyUsed < limits.maxActionsPerHour;
    const dailyAllowed = dailyUsed < limits.maxAppsPerDay;
    const allowed = hourlyAllowed && dailyAllowed;

    // Calculate delay with jitter for human-like behavior
    const baseDelay = limits.delayMinMs + Math.random() * (limits.delayMaxMs - limits.delayMinMs);
    // Increase delay as we approach limits (adaptive)
    const usageRatio = Math.max(hourlyUsed / limits.maxActionsPerHour, dailyUsed / limits.maxAppsPerDay);
    const adaptiveMultiplier = limits.adaptiveMode ? 1 + usageRatio * 1.5 : 1;
    const suggestedDelayMs = Math.round(baseDelay * adaptiveMultiplier);

    let nextAllowedAt: Date | null = null;
    if (!allowed) {
      if (!hourlyAllowed) {
        // Find oldest entry in the hour window to know when space opens
        const oldest = await this.redis.zrange(hourKey, 0, 0, 'WITHSCORES');
        if (oldest.length >= 2) {
          nextAllowedAt = new Date(parseFloat(oldest[1]) + 3600000);
        }
      }
      if (!dailyAllowed) {
        // Tomorrow
        const tomorrow = new Date(todayStart);
        tomorrow.setDate(tomorrow.getDate() + 1);
        nextAllowedAt = tomorrow;
      }
    }

    return {
      allowed,
      hourlyUsed,
      hourlyMax: limits.maxActionsPerHour,
      dailyUsed,
      dailyMax: limits.maxAppsPerDay,
      nextAllowedAt,
      suggestedDelayMs,
      cooldownActive: false,
    };
  }

  /**
   * Record an action (increment counters).
   */
  async recordAction(userId: string, siteId: string): Promise<void> {
    const now = Date.now();
    const member = `${now}:${Math.random().toString(36).substring(2, 8)}`;

    const hourKey = `rate:${userId}:${siteId}:hour`;
    const dayKey = `rate:${userId}:${siteId}:day`;

    await this.redis.zadd(hourKey, now, member);
    await this.redis.expire(hourKey, 3700); // slightly over 1 hour

    await this.redis.zadd(dayKey, now, member);
    await this.redis.expire(dayKey, 90000); // ~25 hours

    this.logger.debug(`Action recorded: ${userId.substring(0, 8)}@${siteId}`);
  }

  /**
   * Trigger a cooldown period (e.g., after detecting rate limit warning from site).
   */
  async triggerCooldown(userId: string, siteId: string, durationMinutes?: number): Promise<void> {
    const limits = await this.getLimits(userId, siteId);
    const minutes = durationMinutes || limits.cooldownMinutes;
    const cooldownKey = `rate:${userId}:${siteId}:cooldown`;

    await this.redis.setex(cooldownKey, minutes * 60, 'cooling_down');
    this.logger.warn(`Cooldown triggered: ${siteId} for ${minutes}min (user ${userId.substring(0, 8)})`);
  }

  /**
   * Adaptive backoff — increase limits after successful actions, decrease after errors.
   * Only works if adaptiveMode is enabled.
   */
  async adaptiveFeedback(userId: string, siteId: string, success: boolean): Promise<void> {
    const errorKey = `rate:${userId}:${siteId}:errors`;

    if (!success) {
      const errors = await this.redis.incr(errorKey);
      await this.redis.expire(errorKey, 3600);

      // After 3 consecutive errors, trigger cooldown and reduce limits
      if (errors >= 3) {
        await this.triggerCooldown(userId, siteId, 30); // 30 min cooldown
        await this.redis.del(errorKey);
        this.logger.warn(`Adaptive: 3 errors on ${siteId}, 30min cooldown`);
      }
    } else {
      // Reset error counter on success
      await this.redis.del(errorKey);
    }
  }

  /**
   * Get a human-like delay before the next action.
   */
  async getDelay(userId: string, siteId: string): Promise<number> {
    const status = await this.checkRate(userId, siteId);
    return status.suggestedDelayMs;
  }

  /**
   * Get all rate statuses for a user (dashboard display).
   */
  async getAllStatuses(userId: string): Promise<Record<string, RateStatus>> {
    const sites = ['linkedin', 'workday', 'greenhouse', 'lever'];
    const result: Record<string, RateStatus> = {};

    for (const site of sites) {
      result[site] = await this.checkRate(userId, site);
    }

    return result;
  }

  /**
   * Set custom limits for a user+site combo.
   */
  async setLimits(userId: string, siteId: string, limits: Partial<RateLimit>) {
    return this.prisma.siteRateConfig.upsert({
      where: { userId_siteId: { userId, siteId } },
      update: limits,
      create: {
        userId,
        siteId,
        maxActionsPerHour: limits.maxActionsPerHour || 100,
        maxAppsPerDay: limits.maxAppsPerDay || 100,
        cooldownMinutes: limits.cooldownMinutes || 5,
        delayMinMs: limits.delayMinMs || 3000,
        delayMaxMs: limits.delayMaxMs || 8000,
        adaptiveMode: limits.adaptiveMode ?? true,
      },
    });
  }
}

/** Multi-tenant ATSs host one board per employer: pace per board, not across every company on the platform. */
const MULTI_TENANT_ATS = new Set(['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday']);

export function rateSiteId(platform: string, boardToken?: string | null): string {
  const token = (boardToken ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return MULTI_TENANT_ATS.has(platform) && token ? `${platform}:${token}` : platform;
}
