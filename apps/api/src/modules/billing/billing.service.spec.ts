import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { BillingService, mapStripeStatus } from './billing.service';

const ENV: Record<string, string> = {
  STRIPE_WEBHOOK_SECRET: 'whsec_test',
  STRIPE_PRICE_PRO: 'price_pro',
  STRIPE_PRICE_TEAM: 'price_team',
  WEB_URL: 'http://localhost:3000',
};

function setup(opts: { stripe?: any | null; env?: Record<string, string>; existing?: any } = {}) {
  const rows = new Map<string, any>();
  if (opts.existing) rows.set(opts.existing.userId, opts.existing);
  const prisma = {
    subscription: {
      findUnique: vi.fn(async ({ where }: any) => rows.get(where.userId) ?? null),
      findFirst: vi.fn(async ({ where }: any) =>
        [...rows.values()].find((r) => where.OR.some((c: any) => (c.stripeSubscriptionId && r.stripeSubscriptionId === c.stripeSubscriptionId) || (c.stripeCustomerId && r.stripeCustomerId === c.stripeCustomerId))) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const cur = rows.get(where.userId);
        const next = cur ? { ...cur, ...update } : { plan: 'free', status: 'active', ...create };
        rows.set(where.userId, next);
        return next;
      }),
    },
    user: { findUnique: vi.fn(async () => ({ email: 'a@b.c', name: 'A' })) },
    application: { count: vi.fn(async () => 3) },
    llmUsage: { aggregate: vi.fn(async () => ({ _sum: { inputTokens: 100, outputTokens: 50 } })) },
  };
  const config = { get: (k: string, d?: unknown) => (opts.env ?? ENV)[k] ?? d };
  const plans = { limits: vi.fn(async () => ({ plan: 'pro', maxDailyApplications: 50, maxFollows: 100, byok: true })) };
  const audit = { record: vi.fn(async () => {}) };
  const svc = new BillingService(prisma as any, config as any, plans as any, audit as any, (opts.stripe ?? null) as any);
  return { svc, prisma, rows, audit };
}

function stripeMock(event?: any) {
  return {
    webhooks: {
      constructEvent: vi.fn((_body: Buffer, sig: string) => {
        if (sig !== 'good') throw new Error('bad signature');
        return event;
      }),
    },
    subscriptions: {
      retrieve: vi.fn(async () => ({ id: 'sub_1', status: 'active', current_period_end: 1_800_000_000 })),
      cancel: vi.fn(async () => ({})),
    },
    customers: { create: vi.fn(async () => ({ id: 'cus_1' })) },
    checkout: { sessions: { create: vi.fn(async () => ({ url: 'https://checkout.stripe.test/s' })) } },
    billingPortal: { sessions: { create: vi.fn(async () => ({ url: 'https://portal.stripe.test/p' })) } },
  };
}

describe('BillingService when Stripe is not configured', () => {
  it('returns 503 "Billing not configured" for checkout, portal and webhook', async () => {
    const { svc } = setup();
    await expect(svc.createCheckout('u1', 'pro')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.createCheckout('u1', 'pro')).rejects.toThrow('Billing not configured');
    await expect(svc.createPortal('u1')).rejects.toThrow('Billing not configured');
    await expect(svc.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toThrow('Billing not configured');
  });

  it('overview still works and reports billingEnabled=false with today usage', async () => {
    const { svc } = setup();
    const o = await svc.overview('u1');
    expect(o).toMatchObject({ billingEnabled: false, plan: 'pro', usage: { applicationsSubmitted: 3, llmTokens: 150 } });
  });
});

describe('BillingService webhook', () => {
  it('rejects a bad signature with 400 and writes nothing', async () => {
    const stripe = stripeMock({});
    const { svc, rows } = setup({ stripe });
    await expect(svc.handleWebhook(Buffer.from('{}'), 'forged')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.handleWebhook(undefined, 'good')).rejects.toBeInstanceOf(BadRequestException);
    expect(rows.size).toBe(0);
  });

  it('503s without a webhook secret', async () => {
    const { svc } = setup({ stripe: stripeMock({}), env: { ...ENV, STRIPE_WEBHOOK_SECRET: '' } });
    await expect(svc.handleWebhook(Buffer.from('{}'), 'good')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('checkout.session.completed upserts the subscription and audits the plan change', async () => {
    const event = {
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', client_reference_id: 'u1', customer: 'cus_1', subscription: 'sub_1', metadata: { userId: 'u1', plan: 'pro' } } },
    };
    const { svc, rows, audit } = setup({ stripe: stripeMock(event) });
    await expect(svc.handleWebhook(Buffer.from('{}'), 'good')).resolves.toEqual({ received: true });
    expect(rows.get('u1')).toMatchObject({
      plan: 'pro', status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1',
      currentPeriodEnd: new Date(1_800_000_000 * 1000),
    });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'billing.plan_changed', userId: 'u1', target: 'pro' }));
  });

  it('subscription.updated maps the price to a plan and the Stripe status', async () => {
    const event = {
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_1', customer: 'cus_1', status: 'past_due', current_period_end: 1_800_000_000, items: { data: [{ price: { id: 'price_team' } }] } } },
    };
    const { svc, rows } = setup({ stripe: stripeMock(event), existing: { userId: 'u1', plan: 'pro', status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' } });
    await svc.handleWebhook(Buffer.from('{}'), 'good');
    expect(rows.get('u1')).toMatchObject({ plan: 'team', status: 'past_due' });
  });

  it('subscription.deleted drops the user to free/canceled', async () => {
    const event = { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', items: { data: [] } } } };
    const { svc, rows } = setup({ stripe: stripeMock(event), existing: { userId: 'u1', plan: 'pro', status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' } });
    await svc.handleWebhook(Buffer.from('{}'), 'good');
    expect(rows.get('u1')).toMatchObject({ plan: 'free', status: 'canceled', stripeSubscriptionId: null });
  });

  it('ignores unrelated events and events for unknown users', async () => {
    const other = setup({ stripe: stripeMock({ type: 'invoice.paid', data: { object: {} } }) });
    await expect(other.svc.handleWebhook(Buffer.from('{}'), 'good')).resolves.toEqual({ received: true });
    const unknown = setup({ stripe: stripeMock({ type: 'customer.subscription.updated', data: { object: { id: 'sub_x', customer: 'cus_x', status: 'active' } } }) });
    await unknown.svc.handleWebhook(Buffer.from('{}'), 'good');
    expect(unknown.rows.size).toBe(0);
  });
});

describe('BillingService checkout/portal', () => {
  it('creates a customer once, then a checkout session carrying the user and plan', async () => {
    const stripe = stripeMock();
    const { svc, rows } = setup({ stripe });
    expect(await svc.createCheckout('u1', 'team')).toEqual({ url: 'https://checkout.stripe.test/s' });
    expect(rows.get('u1').stripeCustomerId).toBe('cus_1');
    const args = (stripe.checkout.sessions.create.mock.calls[0] as any)[0];
    expect(args).toMatchObject({ mode: 'subscription', customer: 'cus_1', client_reference_id: 'u1', line_items: [{ price: 'price_team', quantity: 1 }], metadata: { plan: 'team' } });
    await svc.createCheckout('u1', 'pro');
    expect(stripe.customers.create).toHaveBeenCalledTimes(1);
  });

  it('503s when the plan has no price configured; portal needs a customer', async () => {
    const stripe = stripeMock();
    const noPrice = setup({ stripe, env: { ...ENV, STRIPE_PRICE_TEAM: '' } });
    await expect(noPrice.svc.createCheckout('u1', 'team')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(setup({ stripe }).svc.createPortal('u1')).rejects.toBeInstanceOf(BadRequestException);
    const withCustomer = setup({ stripe, existing: { userId: 'u1', stripeCustomerId: 'cus_1' } });
    expect(await withCustomer.svc.createPortal('u1')).toEqual({ url: 'https://portal.stripe.test/p' });
  });

  it('maps Stripe statuses', () => {
    expect(['active', 'trialing', 'past_due', 'unpaid', 'incomplete_expired', undefined].map(mapStripeStatus))
      .toEqual(['active', 'trialing', 'past_due', 'canceled', 'canceled', 'canceled']);
  });
});
