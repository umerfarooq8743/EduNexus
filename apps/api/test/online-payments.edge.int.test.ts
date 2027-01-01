import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays } from '../src/common/dates.js';
import { ENV, type Env } from '../src/config/env.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

// Edge cases of the online-payment webhook (Stripe mocked, no network): the same event delivered twice at
// once, two different "completed" events for one checkout racing each other, and links of another organization.

const WEBHOOK_SECRET = 'whsec_edge_test';
let t: TestApp;
let org: OrgFixture;
let other: OrgFixture;
let accountant: Client;
let accountantOther: Client;
let env: Env;
let today: string;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const students: string[] = [];

let sessions = 0;
const fakeStripe = vi.fn((url: string | URL, init?: RequestInit) => {
  if (String(url).endsWith('/expire')) return Promise.resolve(new Response(JSON.stringify({ id: 'cs', status: 'expired' }), { status: 200 }));
  sessions++;
  const body = Object.fromEntries(init!.body as URLSearchParams);
  return Promise.resolve(new Response(JSON.stringify({ id: `cs_edge_${sessions}`, url: `https://checkout.stripe.com/c/pay/cs_edge_${sessions}`, expires_at: Number(body['expires_at']) }), { status: 200 }));
});

const webhook = (payload: object) => {
  const raw = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${ts}.${raw}`).digest('hex');
  return request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', `t=${ts},v1=${sig}`).send(raw);
};
const completed = (eventId: string, link: { id: string; sessionId: string }, amountMinor: number) => ({
  id: eventId,
  type: 'checkout.session.completed',
  data: { object: { id: link.sessionId, object: 'checkout.session', payment_status: 'paid', amount_total: amountMinor, currency: 'usd', client_reference_id: link.id, payment_intent: `pi_${eventId}` } },
});

async function setupFees(o: OrgFixture, client: Client, prefix: string) {
  const p = t.prisma;
  const A = o.campuses.a;
  const finance = await loginAs(t.app, (await createUser(p, o, [{ role: 'finance_manager', campusId: A }])).email);
  const year = await p.academicYear.create({ data: { organizationId: o.organizationId, name: 'Current', code: 'CUR', isCurrent: true, startDate: day(addDays(today, -200)), endDate: day(addDays(today, 165)) } });
  const cls = await p.schoolClass.create({ data: { organizationId: o.organizationId, campusId: A, name: 'Grade 6', code: 'G6', gradeLevel: 6 } });
  const sec = await p.section.create({ data: { organizationId: o.organizationId, campusId: A, classId: cls.id, name: 'A', code: 'A' } });
  const ids: string[] = [];
  for (let n = 1; n <= 2; n++) {
    const s = await p.student.create({ data: { organizationId: o.organizationId, campusId: A, admissionNumber: `${prefix}-${n}`, firstName: `Kid${n}`, lastName: prefix, gender: 'FEMALE', dateOfBirth: day('2014-01-01'), admissionDate: day(addDays(today, -150)) } });
    await p.enrollment.create({ data: { organizationId: o.organizationId, campusId: A, studentId: s.id, academicYearId: year.id, classId: cls.id, sectionId: sec.id, rollNumber: n, startDate: day(addDays(today, -150)) } });
    ids.push(s.id);
  }
  const head = (await finance.post('/fee-heads', { name: 'Tuition', code: 'TUI' })).body.id as string;
  expect((await finance.post('/fee-structures', { campusId: A, academicYearId: year.id, classId: cls.id, name: 'Grade 6', dueDay: 28, lateFee: 0, items: [{ feeHeadId: head, amount: 5000, frequency: 'MONTHLY' }] })).status).toBe(201);
  const gen = await client.post('/fee-vouchers/generate', { campusId: A, period: today.slice(0, 7), issueDate: today, dueDate: addDays(today, 20) });
  expect(gen.body).toMatchObject({ created: 2 });
  return ids;
}

beforeAll(async () => {
  t = await createTestApp();
  env = t.app.get<Env>(ENV);
  org = await createOrganization(t.prisma);
  other = await createOrganization(t.prisma);
  accountant = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'accountant', campusId: org.campuses.a }])).email);
  accountantOther = await loginAs(t.app, (await createUser(t.prisma, other, [{ role: 'accountant', campusId: other.campuses.a }])).email);
  today = (await accountant.get('/dashboard/today')).body.today as string;
  students.push(...(await setupFees(org, accountant, 'OP')));
  await setupFees(other, accountantOther, 'OQ');
  Object.assign(env, { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_edge', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET });
  vi.stubGlobal('fetch', fakeStripe);
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await t.app.get(NotificationEvents).settle();
  await t?.close();
});

const voucherOf = (studentId: string) => t.prisma.feeVoucher.findFirstOrThrow({ where: { studentId, status: { not: 'CANCELLED' } } });
async function linkFor(studentId: string) {
  const v = await voucherOf(studentId);
  const res = await accountant.post(`/fee-vouchers/${v.id}/payment-link`);
  expect(res.status).toBe(201);
  const row = await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: res.body.id } });
  return { voucherId: v.id, id: row.id, sessionId: row.providerSessionId };
}

describe('online payment webhook races', () => {
  it('records one payment when the same event arrives twice at once', async () => {
    const link = await linkFor(students[0]!);
    const event = completed('evt_edge_same', link, 500_000);
    const results = await Promise.all([webhook(event), webhook(event), webhook(event)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    // Later copies answer "duplicate" (with the first copy's outcome, when it had committed by then).
    expect(results.filter((r) => r.body.outcome === 'RECORDED' && !r.body.duplicate)).toHaveLength(1);
    expect(results.filter((r) => r.body.duplicate === true)).toHaveLength(2);
    expect(await t.prisma.feePayment.count({ where: { voucherId: link.voucherId } })).toBe(1);
    expect(await t.prisma.paymentWebhookEvent.count({ where: { eventId: 'evt_edge_same' } })).toBe(1);
    expect((await voucherOf(students[0]!)).status).toBe('PAID');
  });

  it('records one payment when two different completed events for one checkout race', async () => {
    const link = await linkFor(students[1]!);
    const results = await Promise.all([webhook(completed('evt_edge_a', link, 500_000)), webhook(completed('evt_edge_b', link, 500_000))]);
    // Before the fix one of the two deadlocked and answered 500.
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(results.filter((r) => r.body.outcome === 'RECORDED' && !r.body.duplicate)).toHaveLength(1);
    const payments = await t.prisma.feePayment.findMany({ where: { voucherId: link.voucherId } });
    expect(payments).toHaveLength(1);
    expect(payments[0]!.amount.toNumber()).toBe(5000);
    expect(await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({ status: 'PAID', paymentId: payments[0]!.id });
  });

  it('acknowledges a second payment after the link is paid without recording it', async () => {
    const link = await t.prisma.paymentLink.findFirstOrThrow({ where: { voucher: { studentId: students[1]! }, status: 'PAID' } });
    const late = await webhook(completed('evt_edge_late', { id: link.id, sessionId: link.providerSessionId }, 500_000));
    expect(late.status).toBe(200);
    expect(late.body.outcome).toBe('IGNORED');
    expect(await t.prisma.feePayment.count({ where: { voucherId: link.voucherId } })).toBe(1);
  });
});

describe('online payment isolation and bad input', () => {
  it("cannot create a link for another organization's voucher", async () => {
    const theirs = await t.prisma.feeVoucher.findFirstOrThrow({ where: { organizationId: other.organizationId } });
    expect((await accountant.post(`/fee-vouchers/${theirs.id}/payment-link`)).status).toBe(404);
    expect((await accountant.get(`/fee-vouchers/${theirs.id}`)).status).toBe(404);
  });

  it('ignores an event whose reference names a link of another checkout', async () => {
    const theirs = await t.prisma.feeVoucher.findFirstOrThrow({ where: { organizationId: other.organizationId } });
    const res = await accountantOther.post(`/fee-vouchers/${theirs.id}/payment-link`);
    expect(res.status).toBe(201);
    const theirLink = await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: res.body.id } });
    // A session id that no link has is ignored, whatever the reference says.
    const unknown = await webhook(completed('evt_edge_unknown', { id: theirLink.id, sessionId: 'cs_not_ours' }, 500_000));
    expect(unknown.body).toMatchObject({ outcome: 'IGNORED' });
    // Their checkout session, but naming one of our links as its reference: refused, nothing recorded.
    const ours = await t.prisma.paymentLink.findFirstOrThrow({ where: { organizationId: org.organizationId } });
    const crossed = await webhook(completed('evt_edge_crossed', { id: ours.id, sessionId: theirLink.providerSessionId }, 500_000));
    expect(crossed.body).toMatchObject({ outcome: 'REFUSED' });
    expect(await t.prisma.feePayment.count({ where: { voucherId: theirs.id } })).toBe(0);
  });

  it('refuses unknown providers and empty or non-JSON bodies without leaking internals', async () => {
    expect((await request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/paypal').set('content-type', 'application/json').send('{}')).status).toBe(404);
    const empty = await request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/stripe').set('content-type', 'application/json').send('');
    expect(empty.status).toBe(400);
    const garbage = await request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', 't=1,v1=00').send('not json');
    expect(garbage.status).toBe(400);
    expect(JSON.stringify(garbage.body)).not.toMatch(/\.(ts|js):\d+|SyntaxError/);
  });
});
