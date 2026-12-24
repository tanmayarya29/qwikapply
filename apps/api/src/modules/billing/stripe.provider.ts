import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Stripe from 'stripe';

export type StripeClient = Stripe.Stripe;

/** Injection token. The value is null when STRIPE_SECRET_KEY is unset (billing disabled). */
export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

export const stripeClientProvider: Provider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): StripeClient | null => {
    const key = config.get<string>('STRIPE_SECRET_KEY');
    return key ? new Stripe(key) : null;
  },
};
