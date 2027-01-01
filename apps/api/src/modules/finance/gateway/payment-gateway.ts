import { Inject, Injectable } from '@nestjs/common';
import type { PaymentProvider } from '@school/shared';
import { ENV, type Env } from '../../../config/env.js';
import { StripeCheckoutAdapter } from './stripe.js';
import type { PaymentGatewayAdapter } from './types.js';

/**
 * Picks the configured provider. `none` (the default) means online payments are off and staff are told so;
 * a provider without its keys counts as not set up rather than pretending to work.
 */
@Injectable()
export class PaymentGateway {
  constructor(@Inject(ENV) private readonly env: Env) {}

  status(): { provider: PaymentProvider; configured: boolean; note: string } {
    const provider = this.env.PAYMENT_PROVIDER;
    if (provider === 'none') return { provider, configured: false, note: 'Online payments aren’t set up on this server.' };
    const missing = [!this.env.STRIPE_SECRET_KEY && 'STRIPE_SECRET_KEY', !this.env.STRIPE_WEBHOOK_SECRET && 'STRIPE_WEBHOOK_SECRET'].filter(Boolean);
    if (missing.length) return { provider, configured: false, note: `Stripe needs ${missing.join(' and ')} on the server.` };
    return { provider, configured: true, note: 'Payment links open a Stripe Checkout page.' };
  }

  /** The adapter for new payment links, or null when online payments are off or not fully configured. */
  adapter(): PaymentGatewayAdapter | null {
    if (!this.status().configured) return null;
    return new StripeCheckoutAdapter(this.env.STRIPE_SECRET_KEY!, this.env.STRIPE_WEBHOOK_SECRET!);
  }

  /** The adapter that verifies webhooks for `provider` (from the URL), or null if it isn't the configured one. */
  webhookAdapter(provider: string): PaymentGatewayAdapter | null {
    const adapter = this.adapter();
    return adapter && adapter.provider === provider ? adapter : null;
  }

  successUrl(): string {
    return this.env.PAYMENT_SUCCESS_URL ?? `${this.env.APP_URL.replace(/\/$/, '')}/payment-complete?status=success`;
  }

  cancelUrl(): string {
    return this.env.PAYMENT_CANCEL_URL ?? `${this.env.APP_URL.replace(/\/$/, '')}/payment-complete?status=cancelled`;
  }
}
