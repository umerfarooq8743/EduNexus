import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays } from '../src/common/dates.js';
import { ENV, type Env } from '../src/config/env.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

// Phase D remainder: fee reminders, per-head income accounts and the online payment gateway (Stripe mocked).

let t: TestApp;
let org: OrgFixture;
let manager: Client; // finance manager, campus A
let accountant: Client; // campus A
let accountantB: Client; // campus B
let principal: Client; // fees:view only
let teacher: Client;
let events: NotificationEvents;
let env: Env;
let today: string;
let thisMonth: string;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const ids = {} as Record<'year' | 'g5' | 'sec' | 'tuition' | 'lab' | 'tuitionIncome' | 's1' | 's2' | 's3' | 's4' | 's5', string>;
const WEBHOOK_SECRET = 'whsec_integration_test';

const fetchCalls: string[] = [];
let sessionCounter = 0;
const fakeStripe = vi.fn((url: string | URL, init?: RequestInit) => {
  fetchCalls.push(String(url));
  if (String(url).endsWith('/expire')) return Promise.resolve(new Response(JSON.stringify({ id: 'cs', status: 'expired' }), { status: 200 }));
  sessionCounter++;
  const body = Object.fromEntries(init!.body as URLSearchParams);
  return Promise.resolve(new Response(JSON.stringify({ id: `cs_test_${sessionCounter}`, url: `https://checkout.stripe.com/c/pay/cs_test_${sessionCounter}`, expires_at: Number(body['expires_at']) }), { status: 200 }));
});

beforeAll(async () => {
  t = await createTestApp();
  env = t.app.get<Env>(ENV);
  events = t.app.get(NotificationEvents);
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  manager = await loginAs(t.app, (await createUser(p, org, [{ role: 'finance_manager', campusId: A }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
  accountantB = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: org.campuses.b }])).email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  teacher = await loginAs(t.app, (await createUser(p, org, [{ role: 'teacher', campusId: A }])).email);
  today = (await accountant.get('/dashboard/today')).body.today as string;
  thisMonth = today.slice(0, 7);
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: day(addDays(today, -200)), endDate: day(addDays(today, 165)) } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.sec = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A' } })).id;
  const guardian = async (studentId: string, n: number, receivesCommunication: boolean, email: string | null) => {
    const g = await p.guardian.create({ data: { organizationId: o, firstName: `Guardian${n}`, lastName: 'Test', phone: `+92300111000${n}`, ...(email ? { email } : {}) } });
    await p.studentGuardian.create({ data: { studentId, guardianId: g.id, relationship: 'MOTHER', receivesCommunication } });
  };
  let n = 0;
  for (const key of ['s1', 's2', 's3', 's4', 's5'] as const) {
    n++;
    const s = await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `R-${n}`, firstName: `Kid${n}`, lastName: 'Test', gender: 'MALE', dateOfBirth: day('2015-01-01'), admissionDate: day(addDays(today, -150)) } });
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: s.id, academicYearId: ids.year, classId: ids.g5, sectionId: ids.sec, rollNumber: n, startDate: day(addDays(today, -150)) } });
    ids[key] = s.id;
  }
  await guardian(ids.s1, 1, true, 'g1@example.test');
  await guardian(ids.s1, 11, false, 'g1-off@example.test'); // doesn't receive communication
  await guardian(ids.s2, 2, true, 'g2@example.test');
  await guardian(ids.s3, 3, false, 'g3@example.test'); // nobody to reach for s3
  await guardian(ids.s4, 4, true, 'g4@example.test');
  await guardian(ids.s5, 5, true, 'g5@example.test');
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await t?.close();
});

const voucherOf = (studentId: string) => t.prisma.feeVoucher.findFirstOrThrow({ where: { studentId, period: thisMonth, status: { not: 'CANCELLED' } } });
const tbRow = async (code: string) => {
  const tb = (await manager.get(`/finance/trial-balance?asOf=${addDays(today, 30)}`)).body as { balanced: boolean; rows: { account: { code: string }; debit: number; credit: number }[] };
  expect(tb.balanced).toBe(true);
  return tb.rows.find((r) => r.account.code === code) ?? { debit: 0, credit: 0 };
};

describe('per-head income accounts', () => {
  it('a fee head may credit its own active income account', async () => {
    const acc = await manager.post('/finance/accounts', { code: '4010', name: 'Tuition income', type: 'INCOME' });
    expect(acc.status).toBe(201);
    ids.tuitionIncome = acc.body.id;
    const expense = await manager.post('/finance/accounts', { code: '5950', name: 'Stationery', type: 'EXPENSE' });
    const options = await manager.get('/fee-heads/income-accounts');
    expect(options.status).toBe(200);
    // Fee income (default) and the school's own income account; not late fees or library fines.
    expect(options.body.items.map((a: { code: string; isDefault: boolean }) => [a.code, a.isDefault])).toEqual([['4000', true], ['4010', false]]);
    expect((await accountant.get('/fee-heads/income-accounts')).status).toBe(403);

    const lateFee = (await manager.get('/finance/accounts')).body.items.find((a: { code: string }) => a.code === '4090');
    expect((await manager.post('/fee-heads', { name: 'Tuition', code: 'TUI', incomeAccountId: lateFee.id })).status).toBe(400);
    expect((await manager.post('/fee-heads', { name: 'Tuition', code: 'TUI', incomeAccountId: expense.body.id })).status).toBe(400);
    const tuition = await manager.post('/fee-heads', { name: 'Tuition', code: 'TUI', sortOrder: 1, incomeAccountId: ids.tuitionIncome });
    expect(tuition.status).toBe(201);
    ids.tuition = tuition.body.id;
    ids.lab = (await manager.post('/fee-heads', { name: 'Lab', code: 'LAB', sortOrder: 2 })).body.id; // default fee income
    const heads = await manager.get('/fee-heads');
    expect(heads.body.items.map((h: { code: string; incomeAccount: { code: string } | null }) => [h.code, h.incomeAccount?.code ?? null])).toEqual([['TUI', '4010'], ['LAB', null]]);
    // The database refuses a non-income account even if the API is bypassed.
    await expect(t.prisma.feeHead.update({ where: { id: ids.lab }, data: { incomeAccountId: expense.body.id } })).rejects.toThrow(/income account/);
    // An account a fee head credits can't be deactivated.
    expect((await manager.patch(`/finance/accounts/${ids.tuitionIncome}`, { isActive: false })).status).toBe(409);
  });

  it('voucher generation splits income per account, and cancelling reverses the same split', async () => {
    const s = await manager.post('/fee-structures', {
      campusId: org.campuses.a, academicYearId: ids.year, classId: ids.g5, name: 'Grade 5', dueDay: 10, lateFee: 200,
      items: [{ feeHeadId: ids.tuition, amount: 4500, frequency: 'MONTHLY' }, { feeHeadId: ids.lab, amount: 1000, frequency: 'MONTHLY' }],
    });
    expect(s.status).toBe(201);
    const gen = await accountant.post('/fee-vouchers/generate', { campusId: org.campuses.a, period: thisMonth, issueDate: addDays(today, -10), dueDate: addDays(today, -1) });
    expect(gen.body).toMatchObject({ created: 5, totals: { gross: 27500, net: 27500 } });
    await events.settle();
    const journal = await t.prisma.journalEntry.findFirstOrThrow({ where: { organizationId: org.organizationId, source: 'FEE_VOUCHER' }, include: { lines: { include: { account: true } } } });
    const credits = Object.fromEntries(journal.lines.filter((l) => l.credit.toNumber() > 0).map((l) => [l.account.code, l.credit.toNumber()]));
    // 5 students × 4500 tuition → 4010; 5 × 1000 lab → 4000.
    expect(credits).toEqual({ '4010': 22500, '4000': 5000 });
    const lines = await t.prisma.feeVoucherLine.findMany({ where: { voucher: { studentId: ids.s1, period: thisMonth } }, include: { incomeAccount: true }, orderBy: { position: 'asc' } });
    expect(lines.map((l) => [l.description, l.incomeAccount?.code])).toEqual([['Tuition', '4010'], ['Lab', '4000']]);

    const v5 = await voucherOf(ids.s5);
    expect((await manager.post(`/fee-vouchers/${v5.id}/cancel`, { reason: 'Left before the month started' })).status).toBe(201);
    // Generation Cr 4010 22,500 / 4000 5,000; cancellation Dr 4010 4,500 / 4000 1,000.
    expect(await tbRow('4010')).toMatchObject({ credit: 18000, debit: 0 });
    expect(await tbRow('4000')).toMatchObject({ credit: 4000, debit: 0 });
    expect(await tbRow('1100')).toMatchObject({ debit: 22000 });
    // Changing the head later doesn't touch what was posted.
    expect((await manager.patch(`/fee-heads/${ids.tuition}`, { incomeAccountId: null })).body.incomeAccountId).toBeNull();
    expect(await tbRow('4010')).toMatchObject({ credit: 18000 });
    expect((await manager.patch(`/fee-heads/${ids.tuition}`, { incomeAccountId: ids.tuitionIncome })).status).toBe(200);
  });
});

describe('fee reminders', () => {
  const body = (over: object = {}) => ({ campusId: org.campuses.a, kind: 'OVERDUE', ...over });
  const reminderMails = () => t.prisma.notificationDelivery.findMany({ where: { organizationId: org.organizationId, event: 'FEE_REMINDER' }, orderBy: { recipient: 'asc' } });

  it('needs fees:edit at the campus', async () => {
    expect((await teacher.post('/fee-vouchers/reminders', body({ dryRun: true }))).status).toBe(403);
    expect((await principal.post('/fee-vouchers/reminders', body({ dryRun: true }))).status).toBe(403);
    expect((await accountantB.post('/fee-vouchers/reminders', body({ dryRun: true }))).status).toBe(404);
    expect((await accountantB.post('/fee-vouchers/reminders', body({ dryRun: true }), org.campuses.a)).status).toBe(403);
    expect((await accountant.post('/fee-vouchers/reminders', body({ kind: 'DUE_SOON' }))).status).toBe(400);
  });

  it('previews owed vouchers only: paid and cancelled ones and unreachable guardians are left out', async () => {
    const v4 = await voucherOf(ids.s4);
    expect((await accountant.post(`/fee-vouchers/${v4.id}/payments`, { amount: 5700, method: 'CASH', paidOn: today })).status).toBe(201);
    const dry = await accountant.post('/fee-vouchers/reminders', body({ dryRun: true }));
    expect(dry.status).toBe(200);
    // s1, s2, s3 owe (s4 paid, s5 cancelled); s3's only guardian doesn't receive communication.
    expect(dry.body).toMatchObject({ vouchers: 3, toSend: 2, students: 2, guardians: 2, withoutContact: 1, recentlyReminded: 0, balance: 11000, sent: 0, channels: ['EMAIL'] });
    expect(await reminderMails()).toHaveLength(0);
    const soon = await accountant.post('/fee-vouchers/reminders', body({ kind: 'DUE_SOON', dueWithinDays: 7, dryRun: true }));
    expect(soon.body).toMatchObject({ vouchers: 0, sent: 0 }); // everything here is already overdue
  });

  it('sends once, then waits three days before reminding the same voucher again', async () => {
    const sent = await accountant.post('/fee-vouchers/reminders', body());
    expect(sent.body).toMatchObject({ sent: 2, guardians: 2 });
    await events.settle();
    const mails = await reminderMails();
    expect(mails.map((m) => [m.channel, m.recipient])).toEqual([['EMAIL', 'g1@example.test'], ['EMAIL', 'g2@example.test']]);
    expect(mails[0]!.subject).toMatch(/^Fee reminder: FV-/);
    expect(mails[0]!.body).toContain('5,500.00');

    const again = await accountant.post('/fee-vouchers/reminders', body());
    expect(again.body).toMatchObject({ vouchers: 1, toSend: 0, recentlyReminded: 2, sent: 0 });
    await t.prisma.feeVoucher.updateMany({ where: { organizationId: org.organizationId, lastReminderAt: { not: null } }, data: { lastReminderAt: new Date(Date.now() - 4 * 86_400_000) } });
    expect((await accountant.post('/fee-vouchers/reminders', body())).body).toMatchObject({ sent: 2 });
    await events.settle();
    expect(await reminderMails()).toHaveLength(4);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, action: 'REMIND' } });
    expect(audit).toHaveLength(2); // one entry per run that sent something
    expect(JSON.stringify(audit)).not.toContain('@example.test');
  });
});

describe('online payments', () => {
  const stripe = () => Object.assign(env, { PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_integration', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET });
  const webhook = (payload: object, opts: { ts?: number; secret?: string } = {}) => {
    const raw = JSON.stringify(payload);
    const ts = opts.ts ?? Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', opts.secret ?? WEBHOOK_SECRET).update(`${ts}.${raw}`).digest('hex');
    return request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', `t=${ts},v1=${sig}`).send(raw);
  };
  const completed = (eventId: string, link: { id: string; sessionId: string }, amountMinor: number, currency = 'usd') => ({
    id: eventId,
    type: 'checkout.session.completed',
    data: { object: { id: link.sessionId, object: 'checkout.session', payment_status: 'paid', amount_total: amountMinor, currency, client_reference_id: link.id, payment_intent: `pi_${eventId}` } },
  });
  const linkFor = async (studentId: string) => {
    const v = await voucherOf(studentId);
    const res = await accountant.post(`/fee-vouchers/${v.id}/payment-link`);
    expect(res.status).toBe(201);
    const row = await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: res.body.id } });
    return { voucherId: v.id, id: row.id, sessionId: row.providerSessionId, body: res.body as { amount: number; url: string; reused: boolean; status: string } };
  };

  it('says it isn’t set up while the provider is none', async () => {
    const v = await voucherOf(ids.s2);
    const detail = await accountant.get(`/fee-vouchers/${v.id}`);
    expect(detail.body.onlinePayments).toMatchObject({ provider: 'none', configured: false });
    expect(detail.body.paymentLinks).toEqual([]);
    expect((await accountant.post(`/fee-vouchers/${v.id}/payment-link`)).status).toBe(503);
    expect((await webhook({ id: 'evt_x', type: 'checkout.session.completed' })).status).toBe(404);
  });

  it('creates one open link per voucher for the payable amount (provider mocked, no network)', async () => {
    stripe();
    vi.stubGlobal('fetch', fakeStripe);
    const v = await voucherOf(ids.s2);
    expect((await teacher.post(`/fee-vouchers/${v.id}/payment-link`)).status).toBe(403);
    expect((await accountantB.post(`/fee-vouchers/${v.id}/payment-link`)).status).toBe(404);
    const first = await linkFor(ids.s2);
    // Balance 5,500 plus the 200 late fee that applies when paid today.
    expect(first.body).toMatchObject({ amount: 5700, status: 'OPEN', reused: false, url: expect.stringContaining('checkout.stripe.com') as string });
    const again = await linkFor(ids.s2);
    expect(again.body.reused).toBe(true);
    expect(again.id).toBe(first.id);
    expect(fetchCalls.every((u) => u.startsWith('https://api.stripe.com/v1/'))).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    const detail = await accountant.get(`/fee-vouchers/${v.id}`);
    expect(detail.body).toMatchObject({ onlinePayments: { provider: 'stripe', configured: true }, canCreatePaymentLink: true, paymentLinks: [{ id: first.id, status: 'OPEN' }] });
  });

  it('verifies the webhook signature and refuses replays', async () => {
    const link = await t.prisma.paymentLink.findFirstOrThrow({ where: { voucher: { studentId: ids.s2 }, status: 'OPEN' } });
    const payload = completed('evt_bad', { id: link.id, sessionId: link.providerSessionId }, 570000);
    expect((await webhook(payload, { secret: 'whsec_wrong' })).status).toBe(400);
    expect((await webhook(payload, { ts: Math.floor(Date.now() / 1000) - 600 })).status).toBe(400); // replayed later
    const unsigned = await request(t.app.getHttpServer()).post('/api/v1/payment-gateway/webhooks/stripe').set('content-type', 'application/json').send(JSON.stringify(payload));
    expect(unsigned.status).toBe(400);
    expect(await t.prisma.feePayment.count({ where: { voucherId: link.voucherId } })).toBe(0);
    expect(await t.prisma.paymentWebhookEvent.count({ where: { eventId: 'evt_bad' } })).toBe(0);
  });

  it('records the payment once through the normal rules (late fee, ledger, audit), idempotent by event id', async () => {
    const link = await t.prisma.paymentLink.findFirstOrThrow({ where: { voucher: { studentId: ids.s2 }, status: 'OPEN' } });
    const bankBefore = (await tbRow('1010')).debit;
    const ok = await webhook(completed('evt_paid_1', { id: link.id, sessionId: link.providerSessionId }, 570000));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ received: true, outcome: 'RECORDED' });
    const replay = await webhook(completed('evt_paid_1', { id: link.id, sessionId: link.providerSessionId }, 570000));
    expect(replay.body).toMatchObject({ received: true, duplicate: true });
    const otherEvent = await webhook({ ...completed('evt_paid_2', { id: link.id, sessionId: link.providerSessionId }, 570000), type: 'checkout.session.async_payment_succeeded' });
    expect(otherEvent.body).toMatchObject({ outcome: 'IGNORED' });

    const payments = await t.prisma.feePayment.findMany({ where: { voucherId: link.voucherId } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ method: 'ONLINE', reference: 'pi_evt_paid_1' });
    expect(payments[0]!.amount.toNumber()).toBe(5700);
    const v = await t.prisma.feeVoucher.findUniqueOrThrow({ where: { id: link.voucherId } });
    expect([v.status, v.fineAmount.toNumber(), v.paidAmount.toNumber()]).toEqual(['PAID', 200, 5700]);
    expect(await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({ status: 'PAID', paymentId: payments[0]!.id });
    expect((await tbRow('1010')).debit).toBe(bankBefore + 5700); // online money lands in the bank account
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { organizationId: org.organizationId, entityType: 'FeePayment', entityId: payments[0]!.id } });
    expect(audit).toMatchObject({ action: 'PAYMENT_RECEIVED', actorUserId: null, actorName: 'Online payment (Stripe)' });
  });

  it('refuses a paid amount that differs from the link, and an overpayment after a counter payment', async () => {
    const l1 = await linkFor(ids.s1);
    const wrong = await webhook(completed('evt_wrong_amount', { id: l1.id, sessionId: l1.sessionId }, 100));
    expect(wrong.status).toBe(200);
    expect(wrong.body.outcome).toBe('REFUSED');
    expect(await t.prisma.feePayment.count({ where: { voucherId: l1.voucherId } })).toBe(0);
    expect(await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: l1.id } })).toMatchObject({ status: 'REFUSED', failureReason: expect.stringContaining('was paid, but the link was for 5700.00') as string });

    const l3 = await linkFor(ids.s3);
    expect((await accountant.post(`/fee-vouchers/${l3.voucherId}/payments`, { amount: 5700, method: 'CASH', paidOn: today })).status).toBe(201);
    const late = await webhook(completed('evt_after_counter', { id: l3.id, sessionId: l3.sessionId }, 570000));
    expect(late.body.outcome).toBe('REFUSED');
    expect(await t.prisma.feePayment.count({ where: { voucherId: l3.voucherId } })).toBe(1);
    expect((await t.prisma.paymentLink.findUniqueOrThrow({ where: { id: l3.id } })).failureReason).toMatch(/already paid/);
    expect(await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, entityType: 'PaymentLink', action: 'REJECT' } })).toBe(2);
    // The webhook log is append-only.
    await expect(t.prisma.paymentWebhookEvent.deleteMany({ where: { eventId: 'evt_after_counter' } })).rejects.toThrow(/cannot be/);
  });
});
