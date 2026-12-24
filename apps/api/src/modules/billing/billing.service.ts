import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { isPlan, Plan, PlanService } from './plan.service';
import { STRIPE_CLIENT, StripeClient } from './stripe.provider';

const NOT_CONFIGURED = 'Billing not configured';

type SubStatus = 'active' | 'trialing' | 'past_due' | 'canceled';

/** Stripe statuses collapse to the four we store. Anything not paying is treated as canceled. */
export function mapStripeStatus(status: string | undefined | null): SubStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    default:
      return 'canceled';
  }
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly plans: PlanService,
    private readonly audit: AuditService,
    @Inject(STRIPE_CLIENT) private readonly stripe: StripeClient | null,
  ) {}

  get enabled(): boolean {
    return !!this.stripe;
  }

  private requireStripe(): StripeClient {
    if (!this.stripe) throw new ServiceUnavailableException(NOT_CONFIGURED);
    return this.stripe;
  }

  private webUrl(): string {
    return String(this.config.get('WEB_URL', 'http://localhost:3000')).split(',')[0].trim().replace(/\/$/, '');
  }

  private priceFor(plan: Plan): string | undefined {
    if (plan === 'pro') return this.config.get<string>('STRIPE_PRICE_PRO') || undefined;
    if (plan === 'team') return this.config.get<string>('STRIPE_PRICE_TEAM') || undefined;
    return undefined;
  }

  private planForPrice(priceId: string | undefined): Plan | undefined {
    if (!priceId) return undefined;
    if (priceId === this.config.get('STRIPE_PRICE_PRO')) return 'pro';
    if (priceId === this.config.get('STRIPE_PRICE_TEAM')) return 'team';
    return undefined;
  }

  // ---- read ----------------------------------------------------------

  async overview(userId: string) {
    const [limits, sub, usage] = await Promise.all([
      this.plans.limits(userId),
      this.prisma.subscription.findUnique({ where: { userId } }),
      this.usageToday(userId),
    ]);
    return {
      billingEnabled: this.enabled,
      plan: limits.plan,
      status: sub?.status ?? 'active',
      currentPeriodEnd: sub?.currentPeriodEnd ?? null,
      limits,
      usage,
    };
  }

  async usageToday(userId: string) {
    const since = startOfUtcDay();
    const [applicationsSubmitted, tokens] = await Promise.all([
      this.prisma.application.count({ where: { userId, appliedAt: { gte: since } } }),
      this.prisma.llmUsage.aggregate({
        where: { userId, createdAt: { gte: since } },
        _sum: { inputTokens: true, outputTokens: true },
      }),
    ]);
    const input = tokens._sum.inputTokens ?? 0;
    const output = tokens._sum.outputTokens ?? 0;
    return {
      since: since.toISOString(),
      applicationsSubmitted,
      llmTokens: input + output,
      llmInputTokens: input,
      llmOutputTokens: output,
    };
  }

  // ---- checkout / portal --------------------------------------------

  async createCheckout(userId: string, plan: Plan): Promise<{ url: string }> {
    const stripe = this.requireStripe();
    if (plan === 'free') throw new BadRequestException('Choose pro or team');
    const price = this.priceFor(plan);
    if (!price) throw new ServiceUnavailableException(`Billing not configured: no price set for plan "${plan}"`);

    const customerId = await this.ensureCustomer(stripe, userId);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: userId,
      line_items: [{ price, quantity: 1 }],
      success_url: `${this.webUrl()}/settings/billing?checkout=success`,
      cancel_url: `${this.webUrl()}/settings/billing?checkout=cancelled`,
      metadata: { userId, plan },
      subscription_data: { metadata: { userId, plan } },
    });
    if (!session.url) throw new ServiceUnavailableException('Stripe did not return a checkout URL');
    await this.audit.record({ userId, actor: userId, action: AuditAction.CheckoutStarted, target: plan });
    return { url: session.url };
  }

  async createPortal(userId: string): Promise<{ url: string }> {
    const stripe = this.requireStripe();
    const sub = await this.prisma.subscription.findUnique({ where: { userId } });
    if (!sub?.stripeCustomerId) throw new BadRequestException('No billing account yet. Start a checkout first.');
    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${this.webUrl()}/settings/billing`,
    });
    return { url: session.url };
  }

  private async ensureCustomer(stripe: StripeClient, userId: string): Promise<string> {
    const existing = await this.prisma.subscription.findUnique({ where: { userId } });
    if (existing?.stripeCustomerId) return existing.stripeCustomerId;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
    const customer = await stripe.customers.create({
      email: user?.email,
      name: user?.name,
      metadata: { userId },
    });
    await this.prisma.subscription.upsert({
      where: { userId },
      create: { userId, stripeCustomerId: customer.id },
      update: { stripeCustomerId: customer.id },
    });
    return customer.id;
  }

  /** Cancels the user's Stripe subscription immediately (used by account deletion). Best-effort. */
  async cancelForUser(userId: string): Promise<boolean> {
    if (!this.stripe) return false;
    const sub = await this.prisma.subscription.findUnique({ where: { userId } });
    if (!sub?.stripeSubscriptionId) return false;
    try {
      await this.stripe.subscriptions.cancel(sub.stripeSubscriptionId);
      return true;
    } catch (err) {
      this.logger.warn(`Could not cancel Stripe subscription for ${userId}: ${(err as Error).message}`);
      return false;
    }
  }

  // ---- webhook -------------------------------------------------------

  /** Verifies the signature against the RAW body and dispatches. Throws 400 on a bad signature. */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined): Promise<{ received: true }> {
    const stripe = this.requireStripe();
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new ServiceUnavailableException(`${NOT_CONFIGURED}: STRIPE_WEBHOOK_SECRET is not set`);
    if (!rawBody || !signature) throw new BadRequestException('Missing Stripe signature or body');

    let event: { type: string; data: { object: any } };
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, secret) as any;
    } catch (err) {
      this.logger.warn(`Stripe webhook signature verification failed: ${(err as Error).message}`);
      throw new BadRequestException('Invalid Stripe signature');
    }

    switch (event.type) {
      case 'checkout.session.completed':
        await this.onCheckoutCompleted(event.data.object);
        break;
      case 'customer.subscription.updated':
        await this.onSubscriptionChanged(event.data.object, false);
        break;
      case 'customer.subscription.deleted':
        await this.onSubscriptionChanged(event.data.object, true);
        break;
      default:
        break; // acknowledged, not handled
    }
    return { received: true };
  }

  private async onCheckoutCompleted(session: any) {
    const userId: string | undefined = session.client_reference_id || session.metadata?.userId;
    if (!userId) {
      this.logger.warn(`checkout.session.completed ${session.id} has no user reference; ignored`);
      return;
    }
    const plan = isPlan(session.metadata?.plan) ? (session.metadata.plan as Plan) : undefined;
    if (!plan || plan === 'free') {
      this.logger.warn(`checkout.session.completed ${session.id} has no valid plan; ignored`);
      return;
    }
    const subscriptionId: string | undefined =
      typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    const customerId: string | undefined =
      typeof session.customer === 'string' ? session.customer : session.customer?.id;

    let periodEnd: Date | null = null;
    let status: SubStatus = 'active';
    if (subscriptionId && this.stripe) {
      try {
        const sub = await this.stripe.subscriptions.retrieve(subscriptionId);
        periodEnd = periodEndOf(sub);
        status = mapStripeStatus(sub.status);
      } catch (err) {
        this.logger.warn(`Could not retrieve subscription ${subscriptionId}: ${(err as Error).message}`);
      }
    }
    await this.applySubscription(userId, {
      plan,
      status,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      currentPeriodEnd: periodEnd,
    });
  }

  private async onSubscriptionChanged(sub: any, deleted: boolean) {
    const customerId: string | undefined = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
    const row = await this.prisma.subscription.findFirst({
      where: {
        OR: [
          ...(sub.id ? [{ stripeSubscriptionId: sub.id as string }] : []),
          ...(customerId ? [{ stripeCustomerId: customerId }] : []),
        ],
      },
    });
    const userId: string | undefined = row?.userId ?? sub.metadata?.userId;
    if (!userId) {
      this.logger.warn(`Subscription event ${sub.id} matches no user; ignored`);
      return;
    }
    const priceId: string | undefined = sub.items?.data?.[0]?.price?.id;
    const status = deleted ? 'canceled' : mapStripeStatus(sub.status);
    const entitled = status !== 'canceled';
    const plan: Plan = !entitled
      ? 'free'
      : (this.planForPrice(priceId) ?? (isPlan(sub.metadata?.plan) ? (sub.metadata.plan as Plan) : row && isPlan(row.plan) ? row.plan : 'free'));

    await this.applySubscription(userId, {
      plan,
      status,
      stripeCustomerId: customerId,
      stripeSubscriptionId: deleted ? null : sub.id,
      currentPeriodEnd: periodEndOf(sub),
    });
  }

  private async applySubscription(
    userId: string,
    next: {
      plan: Plan;
      status: SubStatus;
      stripeCustomerId?: string;
      stripeSubscriptionId?: string | null;
      currentPeriodEnd: Date | null;
    },
  ) {
    const before = await this.prisma.subscription.findUnique({ where: { userId }, select: { plan: true, status: true } });
    const data = {
      plan: next.plan,
      status: next.status,
      currentPeriodEnd: next.currentPeriodEnd,
      ...(next.stripeCustomerId ? { stripeCustomerId: next.stripeCustomerId } : {}),
      ...(next.stripeSubscriptionId !== undefined ? { stripeSubscriptionId: next.stripeSubscriptionId } : {}),
    };
    await this.prisma.subscription.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    if (before?.plan !== next.plan || before?.status !== next.status) {
      await this.audit.record({
        userId,
        actor: 'system',
        action: AuditAction.PlanChanged,
        target: next.plan,
        meta: { from: before?.plan ?? 'free', to: next.plan, status: next.status },
      });
    }
  }
}

/** current_period_end lives on the subscription (old API versions) or on its items (newer ones). */
function periodEndOf(sub: any): Date | null {
  const seconds: number | undefined = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end;
  return typeof seconds === 'number' ? new Date(seconds * 1000) : null;
}
