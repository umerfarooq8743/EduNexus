import type { PaymentProvider } from '@school/shared';

/** What the school asks a provider for: one hosted checkout page for a fixed amount. */
export interface CheckoutRequest {
  /** Our payment link id; sent as the provider's client reference and idempotency key. */
  reference: string;
  /** Amount in the currency's minor units (see `toMinorUnits`). */
  amountMinor: number;
  /** ISO 4217, upper case. */
  currency: string;
  /** Shown to the payer. No personal data: the voucher number and the school name only. */
  description: string;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

export interface CheckoutSession {
  sessionId: string;
  url: string;
  expiresAt: Date;
}

/** A verified webhook event, reduced to what the school's records need. */
export type GatewayEvent =
  | { kind: 'PAID'; eventId: string; eventType: string; sessionId: string; reference: string | null; amountMinor: number; currency: string; providerReference: string | null }
  | { kind: 'EXPIRED' | 'FAILED' | 'PENDING'; eventId: string; eventType: string; sessionId: string }
  | { kind: 'OTHER'; eventId: string; eventType: string };

/** The webhook's signature or timestamp didn't check out; nothing in it may be trusted. */
export class WebhookSignatureError extends Error {}

/** The provider refused or failed a request. The message never contains credentials. */
export class GatewayRequestError extends Error {
  constructor(
    message: string,
    /** 4xx from the provider: the request itself was refused (retrying won't help). */
    readonly refused: boolean,
  ) {
    super(message);
  }
}

export interface PaymentGatewayAdapter {
  readonly provider: Exclude<PaymentProvider, 'none'>;
  readonly label: string;
  createCheckout(req: CheckoutRequest): Promise<CheckoutSession>;
  /** Close an open checkout page so it can't be paid any more. */
  expireCheckout(sessionId: string): Promise<void>;
  /** Verify the signature against the raw body, then parse. Throws `WebhookSignatureError`. */
  parseWebhook(rawBody: Buffer, headers: Readonly<Record<string, string | string[] | undefined>>, now?: Date): GatewayEvent;
}
