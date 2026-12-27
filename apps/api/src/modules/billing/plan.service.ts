import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

export type Plan = 'free' | 'pro' | 'team';

export interface PlanLimits {
  plan: Plan;
  maxDailyApplications: number;
  maxFollows: number;
  /** Bring-your-own AI key allowed. */
  byok: boolean;
}

export const PLAN_LIMITS: Record<Plan, Omit<PlanLimits, 'plan'>> = {
  free: { maxDailyApplications: 5, maxFollows: 10, byok: false },
  pro: { maxDailyApplications: 50, maxFollows: 100, byok: true },
  team: { maxDailyApplications: 200, maxFollows: 500, byok: true },
};

/**
 * Admins are not limited by plans. Finite numbers (not Infinity) so they stay valid JSON and safe in
 * arithmetic; far above anything a person would set. The user's own autopilot daily cap still applies.
 */
export const ADMIN_LIMITS: Omit<PlanLimits, 'plan'> = { maxDailyApplications: 1000, maxFollows: 10000, byok: true };

/** Statuses in which the paid plan is honored. past_due keeps access while Stripe retries the card. */
const ENTITLED_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function isPlan(value: unknown): value is Plan {
  return value === 'free' || value === 'pro' || value === 'team';
}

/**
 * Single source of truth for what a user's plan allows. Admins are effectively unlimited (ADMIN_LIMITS).
 * Other modules (autopilot, discovery) should call limits() rather than hard-coding numbers.
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /** Where nothing can be bought, such as a copy someone runs for themselves, the free limits would be a dead end. */
  private get sellsPlans(): boolean {
    return !this.config || !!this.config.get<string>('STRIPE_SECRET_KEY');
  }

  async getPlan(userId: string): Promise<Plan> {
    const sub = await this.prisma.subscription.findUnique({
      where: { userId },
      select: { plan: true, status: true },
    });
    if (!sub || !isPlan(sub.plan) || !ENTITLED_STATUSES.has(sub.status)) return 'free';
    return sub.plan;
  }

  async isAdmin(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    return user?.role === 'admin';
  }

  async limits(userId: string): Promise<PlanLimits> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (user?.role === 'admin') return { plan: 'team', ...ADMIN_LIMITS };
    const plan = await this.getPlan(userId);
    if (plan === 'free' && !this.sellsPlans) return { plan, ...PLAN_LIMITS.pro, maxDailyApplications: ADMIN_LIMITS.maxDailyApplications };
    return { plan, ...PLAN_LIMITS[plan] };
  }

  /** Clamp a requested daily cap to the plan. Use on read and on update of AutopilotSettings.dailyCap. */
  async clampDailyCap(userId: string, requested: number): Promise<number> {
    const { maxDailyApplications } = await this.limits(userId);
    return Math.max(0, Math.min(requested, maxDailyApplications));
  }
}
