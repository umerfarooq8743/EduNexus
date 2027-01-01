import { createHmac, timingSafeEqual } from 'node:crypto';
import { GatewayRequestError, WebhookSignatureError, type CheckoutRequest, type CheckoutSession, type GatewayEvent, type PaymentGatewayAdapter } from './types.js';

const API = 'https://api.stripe.com/v1';
/** Signed webhooks older (or newer) than this are refused as possible replays. */
export const STRIPE_TOLERANCE_SECONDS = 300;

/**
 * Verifies a `Stripe-Signature` header (`t=<unix>,v1=<hex hmac>[,v1=…]`) against the raw body:
 * HMAC-SHA256 of `${t}.${body}` with the endpoint's signing secret, compared in constant time.
 */
export function verifyStripeSignature(rawBody: Buffer, header: string | undefined, secret: string, now = new Date(), tolerance = STRIPE_TOLERANCE_SECONDS): void {
  if (!header) throw new WebhookSignatureError('Missing signature.');
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '');
  if (!t || !/^\d+$/.test(t) || !signatures.length) throw new WebhookSignatureError('Malformed signature.');
  if (Math.abs(Math.floor(now.getTime() / 1000) - Number(t)) > tolerance) throw new WebhookSignatureError('The signature timestamp is outside the allowed window.');
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  const ok = signatures.some((s) => {
    const given = /^[0-9a-f]+$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.alloc(0);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new WebhookSignatureError('Signature mismatch.');
}

interface StripeSessionObject {
  id?: string;
  url?: string;
  expires_at?: number;
  amount_total?: number;
  currency?: string;
  client_reference_id?: string | null;
  payment_intent?: string | { id?: string } | null;
  payment_status?: string;
}

/** Stripe Checkout over its REST API (no SDK). Not tested against a real Stripe account. */
export class StripeCheckoutAdapter implements PaymentGatewayAdapter {
  readonly provider = 'stripe' as const;
  readonly label = 'Stripe';

  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string,
  ) {}

  private async call(path: string, form: URLSearchParams, idempotencyKey?: string): Promise<StripeSessionObject> {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
        body: form,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GatewayRequestError('Stripe could not be reached.', false);
    }
    const json = (await res.json().catch(() => ({}))) as StripeSessionObject & { error?: { message?: string } };
    if (!res.ok) throw new GatewayRequestError(`Stripe ${res.status}: ${json.error?.message ?? 'request failed'}`.slice(0, 300), res.status >= 400 && res.status < 500);
    return json;
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': req.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(req.amountMinor),
      'line_items[0][price_data][product_data][name]': req.description.slice(0, 250),
      client_reference_id: req.reference,
      'metadata[paymentLinkId]': req.reference,
      'payment_intent_data[metadata][paymentLinkId]': req.reference,
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
      expires_at: String(Math.floor(req.expiresAt.getTime() / 1000)),
    });
    const s = await this.call('/checkout/sessions', form, `link-${req.reference}`);
    if (!s.id || !s.url) throw new GatewayRequestError('Stripe returned no checkout page.', false);
    return { sessionId: s.id, url: s.url, expiresAt: s.expires_at ? new Date(s.expires_at * 1000) : req.expiresAt };
  }

  async expireCheckout(sessionId: string): Promise<void> {
    await this.call(`/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, new URLSearchParams());
  }

  parseWebhook(rawBody: Buffer, headers: Readonly<Record<string, string | string[] | undefined>>, now = new Date()): GatewayEvent {
    const h = headers['stripe-signature'];
    verifyStripeSignature(rawBody, Array.isArray(h) ? h[0] : h, this.webhookSecret, now);
    let event: { id?: string; type?: string; data?: { object?: StripeSessionObject } };
    try {
      event = JSON.parse(rawBody.toString('utf8')) as typeof event;
    } catch {
      throw new WebhookSignatureError('The body is not JSON.');
    }
    if (!event.id || !event.type) throw new WebhookSignatureError('Not a Stripe event.');
    const base = { eventId: event.id, eventType: event.type };
    const o = event.data?.object;
    if (!event.type.startsWith('checkout.session.') || !o?.id) return { kind: 'OTHER', ...base };
    const sessionId = o.id;
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        if (o.payment_status !== 'paid') return { kind: 'PENDING', ...base, sessionId };
        return {
          kind: 'PAID',
          ...base,
          sessionId,
          reference: o.client_reference_id ?? null,
          amountMinor: Number(o.amount_total ?? -1),
          currency: (o.currency ?? '').toUpperCase(),
          providerReference: typeof o.payment_intent === 'string' ? o.payment_intent : (o.payment_intent?.id ?? null),
        };
      case 'checkout.session.expired':
        return { kind: 'EXPIRED', ...base, sessionId };
      case 'checkout.session.async_payment_failed':
        return { kind: 'FAILED', ...base, sessionId };
      default:
        return { kind: 'OTHER', ...base };
    }
  }
}
