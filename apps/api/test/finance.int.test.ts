import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let manager: Client; // finance manager, campus A
let manager2: Client; // second finance manager, campus A (separation of duties)
let accountant: Client; // accountant, campus A
let accountantB: Client; // accountant, campus B
let teacher: Client;

const today = todayIso();
const thisMonth = today.slice(0, 7);
const nextMonth = addDays(`${thisMonth}-01`, 40).slice(0, 7);
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'g5' | 'secA' | 's1' | 's2' | 's3' | 'tuition' | 'annual' | 'admission' | 'structure' | 'v1' | 'v2' | 'p1' | 'p2', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', capacity: 30 } })).id;
  let n = 0;
  for (const key of ['s1', 's2', 's3'] as const) {
    n++;
    const s = await p.student.create({
      data: { organizationId: o, campusId: A, admissionNumber: `F-${n}`, firstName: `Payer${n}`, lastName: 'Test', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(-150) },
    });
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: s.id, academicYearId: ids.year, classId: ids.g5, sectionId: ids.secA, rollNumber: n, startDate: d(-150) } });
    ids[key] = s.id;
  }
  manager = await loginAs(t.app, (await createUser(p, org, [{ role: 'finance_manager', campusId: A }])).email);
  manager2 = await loginAs(t.app, (await createUser(p, org, [{ role: 'finance_manager', campusId: A }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
  accountantB = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: org.campuses.b }])).email);
  teacher = await loginAs(t.app, (await createUser(p, org, [{ role: 'teacher', campusId: A }])).email);
});
afterAll(() => t.close());

const voucherOf = async (studentId: string, period: string) =>
  t.prisma.feeVoucher.findFirstOrThrow({ where: { studentId, period, status: { not: 'CANCELLED' } }, include: { lines: { orderBy: { position: 'asc' } } } });

describe('fee setup', () => {
  it('fee heads: configured by finance managers only, codes unique', async () => {
    expect((await accountant.post('/fee-heads', { name: 'Tuition fee', code: 'TUI' })).status).toBe(403);
    const tuition = await manager.post('/fee-heads', { name: 'Tuition fee', code: 'tui', sortOrder: 1 });
    expect(tuition.status).toBe(201);
    expect(tuition.body.code).toBe('TUI');
    ids.tuition = tuition.body.id;
    expect((await manager.post('/fee-heads', { name: 'Tuition again', code: 'TUI' })).status).toBe(409);
    ids.annual = (await manager.post('/fee-heads', { name: 'Annual charges', code: 'ANN', defaultFrequency: 'ANNUAL', sortOrder: 2 })).body.id;
    ids.admission = (await manager.post('/fee-heads', { name: 'Admission fee', code: 'ADM', defaultFrequency: 'ONE_TIME', sortOrder: 3 })).body.id;
    const list = await accountant.get('/fee-heads');
    expect(list.status).toBe(200);
    expect(list.body.items.map((h: { code: string }) => h.code)).toEqual(['TUI', 'ANN', 'ADM']);
    expect((await teacher.get('/fee-heads')).status).toBe(403);
  });

  it('fee structures: one per class and year, campus-scoped', async () => {
    const body = {
      campusId: org.campuses.a,
      academicYearId: ids.year,
      classId: ids.g5,
      name: 'Grade 5 fees',
      dueDay: 10,
      lateFee: 500,
      items: [
        { feeHeadId: ids.tuition, amount: 4500, frequency: 'MONTHLY' },
        { feeHeadId: ids.annual, amount: 6000, frequency: 'ANNUAL' },
        { feeHeadId: ids.admission, amount: 10000, frequency: 'ONE_TIME' },
      ],
    };
    expect((await accountant.post('/fee-structures', body)).status).toBe(403);
    const created = await manager.post('/fee-structures', body);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ monthlyTotal: 4500, lateFee: 500, schoolClass: { name: 'Grade 5' } });
    ids.structure = created.body.id;
    expect((await manager.post('/fee-structures', body)).status).toBe(409);
    expect((await accountantB.get(`/fee-structures/${ids.structure}`)).status).toBe(404);
    expect((await accountant.get('/fee-structures')).body.items).toHaveLength(1);
  });
});

describe('concessions', () => {
  it('are requested, then approved or rejected by someone else', async () => {
    const req = await accountant.post('/fee-concessions', { studentId: ids.s1, academicYearId: ids.year, feeHeadId: ids.tuition, type: 'PERCENTAGE', value: 50, reason: 'Staff child discount' });
    expect(req.status).toBe(201);
    expect(req.body.status).toBe('PENDING');
    // The accountant can request but not approve.
    expect((await accountant.post(`/fee-concessions/${req.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    const ok = await manager.post(`/fee-concessions/${req.body.id}/decision`, { decision: 'APPROVED' });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('APPROVED');
    expect((await manager2.post(`/fee-concessions/${req.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(409);

    const own = await manager.post('/fee-concessions', { studentId: ids.s2, academicYearId: ids.year, type: 'FIXED', value: 1000, reason: 'Hardship request' });
    expect((await manager.post(`/fee-concessions/${own.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await manager2.post(`/fee-concessions/${own.body.id}/decision`, { decision: 'REJECTED' })).status).toBe(400);
    const rejected = await manager2.post(`/fee-concessions/${own.body.id}/decision`, { decision: 'REJECTED', note: 'Documents missing' });
    expect(rejected.body.status).toBe('REJECTED');
    const list = await manager2.get('/fee-concessions');
    expect(list.body.items).toHaveLength(2);
    expect((await accountantB.get('/fee-concessions')).body.items).toHaveLength(0);
  });
});

describe('vouchers', () => {
  const gen = { campusId: '', period: thisMonth, issueDate: addDays(today, -10), dueDate: addDays(today, -1) };

  it('previews, generates once per student per month and applies concessions', async () => {
    gen.campusId = org.campuses.a;
    expect((await teacher.post('/fee-vouchers/generate', gen)).status).toBe(403);
    const dry = await accountant.post('/fee-vouchers/generate', { ...gen, dryRun: true });
    expect(dry.status).toBe(201);
    // s1: 4500 − 50% + 6000 + 10000 = 18250; s2 and s3: 20500 each.
    expect(dry.body).toMatchObject({ students: 3, toCreate: 3, created: 0, totals: { gross: 61500, concession: 2250, net: 59250 } });
    expect(await t.prisma.feeVoucher.count({ where: { organizationId: org.organizationId } })).toBe(0);

    const real = await accountant.post('/fee-vouchers/generate', gen);
    expect(real.body.created).toBe(3);
    const v1 = await voucherOf(ids.s1, thisMonth);
    ids.v1 = v1.id;
    ids.v2 = (await voucherOf(ids.s2, thisMonth)).id;
    expect(v1.number).toMatch(/^FV-\d{4}-\d{5}$/);
    expect(v1.lines.map((l) => [l.description, l.amount.toNumber(), l.concession.toNumber(), l.net.toNumber()])).toEqual([
      ['Tuition fee', 4500, 2250, 2250],
      ['Annual charges', 6000, 0, 6000],
      ['Admission fee', 10000, 0, 10000],
    ]);
    expect(v1.netAmount.toNumber()).toBe(18250);

    const again = await accountant.post('/fee-vouchers/generate', gen);
    expect(again.body).toMatchObject({ created: 0, skipped: { ALREADY_ISSUED: 3 } });
  });

  it('bills annual and one-time heads only once', async () => {
    const res = await accountant.post('/fee-vouchers/generate', { campusId: org.campuses.a, period: nextMonth, issueDate: `${nextMonth}-01` });
    expect(res.body.created).toBe(3);
    const v = await voucherOf(ids.s1, nextMonth);
    expect(v.lines.map((l) => l.description)).toEqual(['Tuition fee']);
    expect(v.netAmount.toNumber()).toBe(2250);
    expect(v.dueDate.toISOString().slice(0, 10)).toBe(`${nextMonth}-10`); // the structure's due day
  });

  it('lists and shows vouchers within the campus scope', async () => {
    const list = await accountant.get(`/fee-vouchers?period=${thisMonth}&overdue=true`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(3);
    expect(list.body.items[0]).toMatchObject({ overdue: true, lateFeeIfPaidToday: 500 });
    expect((await accountantB.get('/fee-vouchers')).body.total).toBe(0);
    expect((await accountantB.get(`/fee-vouchers/${ids.v1}`)).status).toBe(404);
    const detail = await accountant.get(`/fee-vouchers/${ids.v1}`);
    expect(detail.body).toMatchObject({ balance: 18250, payableToday: 18750, canReceive: true, canReverse: false, canCancel: false, lines: [{}, {}, {}] });
  });
});

describe('payments and reversals', () => {
  it('gives a month’s vouchers for printing, within the campus scope', async () => {
    const res = await accountant.get(`/fee-vouchers/print?period=${thisMonth}&classId=${ids.g5}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(res.body.items.length);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items[0]).toMatchObject({ period: thisMonth, campus: { name: 'Campus A' }, organization: { currency: expect.any(String) as string } });
    expect(res.body.items[0].lines.length).toBeGreaterThan(0);
    expect((await accountantB.get(`/fee-vouchers/print?period=${thisMonth}`)).body.items).toEqual([]);
    expect((await accountant.get('/fee-vouchers/print')).status).toBe(400);
    expect((await teacher.get(`/fee-vouchers/print?period=${thisMonth}`)).status).toBe(403);
  });

  it('receives payments, charges the late fee once and refuses overpayment', async () => {
    const pay = (body: object) => accountant.post(`/fee-vouchers/${ids.v1}/payments`, { paidOn: today, method: 'CASH', ...body });
    expect((await teacher.post(`/fee-vouchers/${ids.v1}/payments`, { amount: 10, paidOn: today, method: 'CASH' })).status).toBe(403);
    expect((await pay({ amount: 18750.01 })).status).toBe(400);
    expect((await pay({ amount: 100, method: 'CHEQUE' })).status).toBe(400); // reference required
    expect((await pay({ amount: 100, paidOn: addDays(today, 1) })).status).toBe(400);
    const first = await pay({ amount: 10000 });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ lateFeeCharged: 500, voucherStatus: 'PARTIALLY_PAID', voucherBalance: 8750 });
    expect(first.body.receiptNumber).toMatch(/^RCT-\d{4}-\d{4}$/);
    ids.p1 = first.body.id;
    const second = await pay({ amount: 8750, method: 'BANK_TRANSFER', reference: 'TRX-5521' });
    expect(second.body).toMatchObject({ lateFeeCharged: 0, voucherStatus: 'PAID', voucherBalance: 0 });
    ids.p2 = second.body.id;
    expect((await pay({ amount: 1 })).status).toBe(409);
  });

  it('reverses with authority and a reason; posted rows are never changed', async () => {
    expect((await accountant.post(`/fee-payments/${ids.p2}/reverse`, { reason: 'Bounced transfer' })).status).toBe(403);
    expect((await manager.post(`/fee-payments/${ids.p2}/reverse`, {})).status).toBe(400);
    const rev = await manager.post(`/fee-payments/${ids.p2}/reverse`, { reason: 'Bank transfer was returned' });
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ amount: -8750, voucherStatus: 'PARTIALLY_PAID', voucherBalance: 8750, reversalOf: { id: ids.p2 } });
    expect((await manager.post(`/fee-payments/${ids.p2}/reverse`, { reason: 'Second attempt' })).status).toBe(409);
    expect((await manager.post(`/fee-payments/${rev.body.id}/reverse`, { reason: 'Reverse the reversal' })).status).toBe(409);
    // The database itself refuses edits and deletions of money records.
    await expect(t.prisma.$executeRaw`UPDATE fee_payments SET amount = 1 WHERE id = ${ids.p1}::uuid`).rejects.toThrow(/immutable/);
    await expect(t.prisma.$executeRaw`DELETE FROM fee_payments WHERE id = ${ids.p1}::uuid`).rejects.toThrow(/immutable/);
    await expect(t.prisma.$executeRaw`DELETE FROM fee_vouchers WHERE id = ${ids.v1}::uuid`).rejects.toThrow(/cancel/);
    const payments = await accountant.get(`/fee-payments?search=${'F-1'}`);
    expect(payments.body).toMatchObject({ total: 3, totalAmount: 10000 });
  });

  it('cancels only unpaid vouchers, after which the month can be re-issued', async () => {
    expect((await accountant.post(`/fee-vouchers/${ids.v2}/cancel`, { reason: 'Wrong class' })).status).toBe(403);
    expect((await manager.post(`/fee-vouchers/${ids.v1}/cancel`, { reason: 'Should fail' })).status).toBe(409);
    const ok = await manager.post(`/fee-vouchers/${ids.v2}/cancel`, { reason: 'Issued before the concession review' });
    expect(ok.body.status).toBe('CANCELLED');
    expect((await manager.post(`/fee-vouchers/${ids.v2}/cancel`, { reason: 'Again please' })).status).toBe(409);
    const regen = await accountant.post('/fee-vouchers/generate', { campusId: org.campuses.a, period: thisMonth, issueDate: addDays(today, -10), dueDate: addDays(today, -1) });
    expect(regen.body).toMatchObject({ created: 1, skipped: { ALREADY_ISSUED: 2 } });
    const v = await voucherOf(ids.s2, thisMonth);
    expect(v.netAmount.toNumber()).toBe(20500); // cancelled lines don't count as billed
  });
});

describe('reports', () => {
  it('overview, defaulters, collections and the student ledger use real records', async () => {
    const overview = await accountant.get('/fees/overview');
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({ collectedToday: 10000, pendingConcessions: 0, overdueVouchers: 3 });
    // Overdue: s1 8750 (18250 + 500 − 10000), s2 20500, s3 20500.
    expect(overview.body.overdue).toBe(49750);
    expect(overview.body.daily).toHaveLength(30);

    const defaulters = await accountant.get('/fees/defaulters');
    expect(defaulters.body.total).toBe(3);
    expect(defaulters.body.totalOverdue).toBe(49750);
    expect(defaulters.body.items.at(-1)).toMatchObject({ balance: 8750, student: { admissionNumber: 'F-1' }, className: 'Grade 5' });

    const coll = await accountant.get(`/fees/collections?from=${today}&to=${today}`);
    expect(coll.body).toMatchObject({ total: 10000, receipts: 2, reversals: { count: 1, amount: 8750 } });

    const ledger = await accountant.get(`/fees/students/${ids.s1}`);
    expect(ledger.body.totals).toMatchObject({ billed: 21000, paid: 10000, balance: 11000, overdue: 8750 });
    expect((await accountantB.get(`/fees/students/${ids.s1}`)).status).toBe(404);
  });
});

describe('accounting', () => {
  it('fee postings keep the books balanced', async () => {
    const tb = await accountant.get(`/finance/trial-balance?asOf=${addDays(today, 60)}`);
    expect(tb.status).toBe(200);
    expect(tb.body.balanced).toBe(true);
    const row = (code: string) => tb.body.rows.find((r: { account: { code: string } }) => r.account.code === code);
    // Receivable = everything still owed on live vouchers (this month 49750 + next month 2250 + 4500 + 4500).
    expect(row('1100')).toMatchObject({ debit: 61000, credit: 0 });
    expect(row('1000')).toMatchObject({ debit: 10000 }); // cash
    expect(row('1010')).toBeUndefined(); // bank transfer received and reversed
    expect(row('4090')).toMatchObject({ credit: 500 }); // late fee
    expect(row('5100')).toMatchObject({ debit: 4500 }); // concessions: 2250 × 2 months
  });

  it('manual journals must balance, are reversed rather than edited', async () => {
    const accounts = (await accountant.get('/finance/accounts')).body.items as { id: string; code: string; balance: number }[];
    const cash = accounts.find((a) => a.code === '1000')!;
    expect(cash.balance).toBe(10000);
    expect((await manager.post('/finance/accounts', { code: '3000', name: 'Opening balance equity', type: 'EQUITY' })).status).toBe(201);
    expect((await accountant.post('/finance/accounts', { code: '3001', name: 'Nope', type: 'EQUITY' })).status).toBe(403);
    const equity = (await accountant.get('/finance/accounts')).body.items.find((a: { code: string }) => a.code === '3000');
    const body = { campusId: org.campuses.a, entryDate: today, memo: 'Opening cash float', lines: [{ accountId: cash.id, debit: 2000 }, { accountId: equity.id, credit: 1500 }] };
    expect((await accountant.post('/finance/journals', body)).status).toBe(400);
    const ok = await accountant.post('/finance/journals', { ...body, lines: [{ accountId: cash.id, debit: 2000 }, { accountId: equity.id, credit: 2000 }] });
    expect(ok.status).toBe(201);
    expect(ok.body.number).toMatch(/^JV-/);
    expect((await accountant.post(`/finance/journals/${ok.body.id}/reverse`, { reason: 'Entered twice', entryDate: today })).status).toBe(403);
    const rev = await manager.post(`/finance/journals/${ok.body.id}/reverse`, { reason: 'Entered twice', entryDate: today });
    expect(rev.status).toBe(201);
    expect(rev.body.reversalOf.id).toBe(ok.body.id);
    expect((await manager.post(`/finance/journals/${ok.body.id}/reverse`, { reason: 'Entered twice', entryDate: today })).status).toBe(409);
    const feeEntry = await t.prisma.journalEntry.findFirstOrThrow({ where: { organizationId: org.organizationId, source: 'FEE_PAYMENT' } });
    expect((await manager.post(`/finance/journals/${feeEntry.id}/reverse`, { reason: 'Not allowed here', entryDate: today })).status).toBe(409);
    await expect(t.prisma.$executeRaw`UPDATE journal_lines SET debit = debit + 1 WHERE entry_id = ${feeEntry.id}::uuid`).rejects.toThrow(/immutable/);
  });

  it('the database rejects an unbalanced journal at commit', async () => {
    const accounts = await t.prisma.ledgerAccount.findMany({ where: { organizationId: org.organizationId, code: { in: ['1000', '4000'] } } });
    const [a, b] = accounts;
    const user = await t.prisma.user.findFirstOrThrow({ where: { organizationId: org.organizationId } });
    await expect(
      t.prisma.journalEntry.create({
        data: {
          organizationId: org.organizationId,
          number: 'JV-TEST-1',
          entryDate: d(0),
          source: 'MANUAL',
          memo: 'Broken',
          createdById: user.id,
          lines: { create: [{ accountId: a!.id, position: 1, debit: 100 }, { accountId: b!.id, position: 2, credit: 90 }] },
        },
      }),
    ).rejects.toThrow(/not balanced/);
  });

  it('records an audit trail for money events', async () => {
    const actions = await t.prisma.auditLog.groupBy({ by: ['action'], where: { organizationId: org.organizationId, module: { in: ['fees', 'fee_collection', 'fee_concessions', 'finance'] } }, _count: { _all: true } });
    const by = Object.fromEntries(actions.map((a) => [a.action, a._count._all]));
    expect(by).toMatchObject({ GENERATE: 3, PAYMENT_RECEIVED: 2, REVERSE: 2, CANCEL: 1, APPROVE: 1, REJECT: 1 });
  });
});

describe('expenses, refunds and financial statements', () => {
  const statements = async () => ({
    pl: (await accountant.get(`/finance/income-statement?from=${addDays(today, -60)}&to=${addDays(today, 60)}`)).body,
    bs: (await accountant.get(`/finance/balance-sheet?asOf=${addDays(today, 60)}`)).body,
  });
  const amount = (section: { lines: { account: { code: string }; amount: number }[] }, code: string) => section.lines.find((l) => l.account.code === code)?.amount ?? 0;
  let accountId: string;
  const expense = (over: object = {}) => ({ campusId: org.campuses.a, accountId, payee: 'City Electric', description: 'Electricity bill', billReference: 'B-77', expenseDate: addDays(today, -2), amount: 1200.5, ...over });

  it('new system accounts take the next free code when an organization already uses theirs', async () => {
    const other = await createOrganization(t.prisma);
    await t.prisma.ledgerAccount.create({ data: { organizationId: other.organizationId, code: '2000', name: 'Our own account', type: 'LIABILITY' } });
    const user = await loginAs(t.app, (await createUser(t.prisma, other, [{ role: 'finance_manager', campusId: null }])).email);
    const res = await user.get('/finance/accounts');
    expect(res.status).toBe(200);
    expect(res.body.items.find((a: { systemKey: string }) => a.systemKey === 'ACCOUNTS_PAYABLE').code).toBe('2001');
  });

  it('an expense is requested, approved by someone else, then paid', async () => {
    const before = await statements();
    const options = await accountant.get('/expenses/options');
    expect(options.body.accounts.map((a: { code: string }) => a.code)).toEqual(['5900']); // not salaries, concessions or refunds
    accountId = options.body.accounts[0].id;
    const salaries = await t.prisma.ledgerAccount.findFirstOrThrow({ where: { organizationId: org.organizationId, systemKey: 'SALARY_EXPENSE' } });
    expect((await accountant.post('/expenses', expense({ accountId: salaries.id }))).status).toBe(400);
    expect((await accountant.post('/expenses', expense({ expenseDate: addDays(today, 2) }))).status).toBe(400);
    expect((await accountantB.post('/expenses', expense())).status).toBe(404);
    expect((await teacher.get('/expenses')).status).toBe(403);

    const e = await accountant.post('/expenses', expense());
    expect(e.status).toBe(201);
    expect(e.body).toMatchObject({ status: 'PENDING', amount: 1200.5 });
    expect((await accountant.post(`/expenses/${e.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await accountant.post(`/expenses/${e.body.id}/pay`, { method: 'CASH', paidOn: today })).status).toBe(409);
    expect((await accountantB.get('/expenses')).body.items).toHaveLength(0);

    expect((await manager.post(`/expenses/${e.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    expect((await manager2.post(`/expenses/${e.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    const accrued = await statements();
    expect(accrued.pl.net).toBeCloseTo(before.pl.net - 1200.5, 2);
    expect(amount(accrued.bs.liabilities, '2000')).toBe(1200.5);

    expect((await accountant.post(`/expenses/${e.body.id}/pay`, { method: 'CASH', paidOn: addDays(today, -5) })).status).toBe(400);
    expect((await accountant.post(`/expenses/${e.body.id}/pay`, { method: 'CHEQUE', paidOn: today })).status).toBe(400);
    const both = await Promise.all([1, 2].map(() => accountant.post(`/expenses/${e.body.id}/pay`, { method: 'CASH', paidOn: today })));
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const paid = await statements();
    expect(paid.pl.net).toBe(accrued.pl.net);
    expect(amount(paid.bs.liabilities, '2000')).toBe(0);
    expect(amount(paid.bs.assets, '1000')).toBeCloseTo(amount(before.bs.assets, '1000') - 1200.5, 2);
    expect(paid.bs.balanced).toBe(true);

    // What was requested is fixed, and rows are never deleted.
    await expect(t.prisma.expense.update({ where: { id: e.body.id }, data: { amount: 1 } })).rejects.toThrow(/fixed once submitted/);
    await expect(t.prisma.expense.delete({ where: { id: e.body.id } })).rejects.toThrow(/cannot be deleted/);

    expect((await accountant.post(`/expenses/${e.body.id}/reverse`, { reason: 'Paid the wrong bill' })).status).toBe(403);
    expect((await manager.post(`/expenses/${e.body.id}/reverse`, { reason: 'Paid the wrong bill' })).body.status).toBe('REVERSED');
    const after = await statements();
    expect(after.pl.net).toBe(before.pl.net);
    expect(after.bs).toEqual(before.bs);
  });

  it('nobody approves their own expense; requests can be withdrawn or rejected; unpaid ones reversed', async () => {
    const own = await manager.post('/expenses', expense());
    expect((await manager.post(`/expenses/${own.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await manager2.post(`/expenses/${own.body.id}/withdraw`, {})).status).toBe(403);
    expect((await manager.post(`/expenses/${own.body.id}/withdraw`, {})).body.status).toBe('CANCELLED');
    const other = await accountant.post('/expenses', expense());
    expect((await manager.post(`/expenses/${other.body.id}/decision`, { decision: 'REJECTED' })).status).toBe(400);
    expect((await manager.post(`/expenses/${other.body.id}/decision`, { decision: 'REJECTED', note: 'Duplicate bill' })).body.status).toBe('REJECTED');
    const third = await accountant.post('/expenses', expense());
    await manager.post(`/expenses/${third.body.id}/decision`, { decision: 'APPROVED' });
    expect((await manager.post(`/expenses/${third.body.id}/reverse`, { reason: 'Bill was cancelled' })).body).toMatchObject({ status: 'REVERSED', paidOn: null });
    expect(amount((await statements()).bs.liabilities, '2000')).toBe(0);
  });

  it('refunds never exceed what was paid, and block reversing that payment', async () => {
    const before = await statements();
    const paidVoucher = await t.prisma.feeVoucher.findFirstOrThrow({ where: { organizationId: org.organizationId, paidAmount: { gt: 0 } }, include: { payments: { where: { reversalOfId: null, reversal: null } } } });
    const paid = paidVoucher.paidAmount.toNumber();
    const url = `/fee-vouchers/${paidVoucher.id}/refunds`;
    const reason = 'Student left the school';
    expect((await accountant.get(`/fee-vouchers/${paidVoucher.id}`)).body).toMatchObject({ refundable: paid, canRefund: true, refunds: [] });
    expect((await accountantB.post(url, { amount: 10, reason })).status).toBe(404);
    expect((await accountant.post(url, { amount: paid + 0.01, reason })).status).toBe(400);
    // Two requests for the whole amount at once: only one fits.
    const both = await Promise.all([1, 2].map(() => accountant.post(url, { amount: paid, reason })));
    expect(both.map((x) => x.status).sort()).toEqual([201, 409]);
    const refund = both.find((x) => x.status === 201)!.body;
    const reversePayment = () => manager.post(`/fee-payments/${paidVoucher.payments[0]!.id}/reverse`, { reason: 'Entered by mistake' });
    expect((await reversePayment()).status).toBe(409);

    expect((await accountant.post(`/fee-refunds/${refund.id}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await manager.post(`/fee-refunds/${refund.id}/decision`, { decision: 'APPROVED' })).body).toMatchObject({ status: 'APPROVED', approvedOn: today });
    expect((await accountant.post(`/fee-refunds/${refund.id}/pay`, { method: 'CASH', paidOn: today })).body.status).toBe('PAID');
    const after = await statements();
    expect(amount(after.pl.expenses, '5110')).toBe(paid);
    expect(amount(after.bs.assets, '1000')).toBe(amount(before.bs.assets, '1000') - paid);
    expect(amount(after.bs.assets, '1100')).toBe(amount(before.bs.assets, '1100')); // the family doesn't owe it again
    expect(after.bs.balanced).toBe(true);
    expect((await accountant.get(`/fee-vouchers/${paidVoucher.id}`)).body).toMatchObject({ refundable: 0, canRefund: false, paidAmount: paid });

    expect((await manager.post(`/fee-refunds/${refund.id}/reverse`, { reason: 'Family returned the money' })).body.status).toBe('REVERSED');
    expect((await statements()).bs).toEqual(before.bs);
    expect((await reversePayment()).status).toBe(201);
  });

  it('statements are limited to people who can see the books', async () => {
    expect((await teacher.get(`/finance/balance-sheet?asOf=${today}`)).status).toBe(403);
    expect((await accountantB.get(`/finance/balance-sheet?asOf=${today}`)).body).toMatchObject({ assets: { total: 0 }, balanced: true });
    expect((await accountant.get(`/finance/income-statement?from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
  });
});
