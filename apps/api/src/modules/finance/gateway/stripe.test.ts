import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StripeCheckoutAdapter, verifyStripeSignature } from './stripe.js';
import { GatewayRequestError, WebhookSignatureError } from './types.js';

const secret = 'whsec_unit_test';
const now = new Date('2026-12-27T10:00:00Z');
const t = Math.floor(now.getTime() / 1000);
const sign = (body: string, ts = t, key = secret) => `t=${ts},v1=${createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')}`;
const event = (type: string, object: object) => JSON.stringify({ id: 'evt_1', type, data: { object } });

afterEach(() => vi.unstubAllGlobals());

describe('Stripe webhook signatures', () => {
  const body = event('checkout.session.completed', { id: 'cs_1' });
  it('accepts a valid signature (also among several v1 values)', () => {
    expect(() => verifyStripeSignature(Buffer.from(body), sign(body), secret, now)).not.toThrow();
    expect(() => verifyStripeSignature(Buffer.from(body), `${sign(body, t, 'old')},v1=${sign(body).split('v1=')[1]}`, secret, now)).not.toThrow();
  });
  it('refuses a wrong secret, a changed body, a missing or malformed header', () => {
    expect(() => verifyStripeSignature(Buffer.from(body), sign(body, t, 'whsec_other'), secret, now)).toThrow(WebhookSignatureError);
    expect(() => verifyStripeSignature(Buffer.from(`${body} `), sign(body), secret, now)).toThrow(/mismatch/);
    expect(() => verifyStripeSignature(Buffer.from(body), undefined, secret, now)).toThrow(/Missing/);
    expect(() => verifyStripeSignature(Buffer.from(body), 'v1=abc', secret, now)).toThrow(/Malformed/);
  });
  it('refuses a replayed (old) or future-dated signature', () => {
    expect(() => verifyStripeSignature(Buffer.from(body), sign(body, t - 301), secret, now)).toThrow(/window/);
    expect(() => verifyStripeSignature(Buffer.from(body), sign(body, t + 301), secret, now)).toThrow(/window/);
    expect(() => verifyStripeSignature(Buffer.from(body), sign(body, t - 299), secret, now)).not.toThrow();
  });
});

describe('Stripe adapter', () => {
  const adapter = new StripeCheckoutAdapter('sk_test_unit', secret);
  it('parses paid, pending, expired and unrelated events', () => {
    const paid = event('checkout.session.completed', { id: 'cs_1', payment_status: 'paid', amount_total: 450050, currency: 'pkr', client_reference_id: 'link-1', payment_intent: 'pi_9' });
    expect(adapter.parseWebhook(Buffer.from(paid), { 'stripe-signature': sign(paid) }, now)).toEqual({
      kind: 'PAID', eventId: 'evt_1', eventType: 'checkout.session.completed', sessionId: 'cs_1', reference: 'link-1', amountMinor: 450050, currency: 'PKR', providerReference: 'pi_9',
    });
    const pending = event('checkout.session.completed', { id: 'cs_1', payment_status: 'unpaid' });
    expect(adapter.parseWebhook(Buffer.from(pending), { 'stripe-signature': sign(pending) }, now).kind).toBe('PENDING');
    const expired = event('checkout.session.expired', { id: 'cs_1' });
    expect(adapter.parseWebhook(Buffer.from(expired), { 'stripe-signature': sign(expired) }, now).kind).toBe('EXPIRED');
    const other = event('charge.refunded', { id: 'ch_1' });
    expect(adapter.parseWebhook(Buffer.from(other), { 'stripe-signature': sign(other) }, now).kind).toBe('OTHER');
  });

  it('creates a Checkout session with form fields and an idempotency key (fetch mocked)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'cs_new', url: 'https://checkout.stripe.com/c/pay/cs_new', expires_at: t + 3600 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const s = await adapter.createCheckout({ reference: 'link-1', amountMinor: 450050, currency: 'PKR', description: 'School: fee voucher FV-2026-00001', successUrl: 'https://app/ok', cancelUrl: 'https://app/no', expiresAt: new Date((t + 3600) * 1000) });
    expect(s).toEqual({ sessionId: 'cs_new', url: 'https://checkout.stripe.com/c/pay/cs_new', expiresAt: new Date((t + 3600) * 1000) });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string>; body: URLSearchParams }];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk_test_unit', 'Idempotency-Key': 'link-link-1' });
    expect(Object.fromEntries(init.body)).toMatchObject({ mode: 'payment', 'line_items[0][price_data][currency]': 'pkr', 'line_items[0][price_data][unit_amount]': '450050', client_reference_id: 'link-1' });
  });

  it('reports refusals without leaking the key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Invalid API Key provided' } }), { status: 401 })));
    const err = await adapter.expireCheckout('cs_1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GatewayRequestError);
    expect((err as GatewayRequestError).refused).toBe(true);
    expect((err as Error).message).not.toContain('sk_test_unit');
  });
});
