import { monthRange, workingDates } from '@school/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let hr: Client; // prepares payroll, records overtime, requests loans
let hr2: Client; // approves overtime and leave
let finance: Client; // approves payroll and loans, exports
let teacher: Client; // linked to employee e1

const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
const today = todayIso();
const month = today.slice(0, 7);
const year = Number(today.slice(0, 4));
const W = workingDates(monthRange(month), MON_FRI, []);
const cents = (n: number) => Math.round(n * 100 + 1e-6) / 100;
const ids = {} as Record<'e1' | 'e2' | 'annual' | 'unpaid' | 'tax' | 'loan' | 'run' | 'overtime', string>;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const A = org.campuses.a;
  const as = async (role: string) => loginAs(t.app, (await createUser(t.prisma, org, [{ role, campusId: A }])).email);
  hr = await as('hr_manager');
  hr2 = await as('hr_manager');
  finance = await as('finance_manager');
  const teacherUser = await createUser(t.prisma, org, [{ role: 'teacher', campusId: A }]);
  teacher = await loginAs(t.app, teacherUser.email);
  const employee = async (over: object) => (await hr.post('/employees', { campusId: A, gender: 'FEMALE', joinDate: `${year - 2}-01-10`, ...over })).body.id as string;
  ids.e1 = await employee({ firstName: 'Ayesha', lastName: 'Teacher', userId: teacherUser.id });
  ids.e2 = await employee({ firstName: '=Cash', lastName: 'Clerk' });
  const component = async (body: object) => (await hr.post('/pay-components', body)).body.id as string;
  const rent = await component({ name: 'House rent', code: 'HRA', type: 'EARNING' });
  const medical = await component({ name: 'Medical', code: 'MED', type: 'EARNING', isTaxable: false });
  const fixedTax = await component({ name: 'Income tax', code: 'TAX', type: 'DEDUCTION', isIncomeTax: true });
  await hr.post(`/employees/${ids.e1}/salaries`, {
    effectiveFrom: `${year - 1}-01-01`,
    basicSalary: 90000,
    items: [{ componentId: rent, amount: 10000 }, { componentId: medical, amount: 5000 }, { componentId: fixedTax, amount: 3000 }],
    bankName: 'City Bank',
    accountTitle: 'Ayesha T',
    accountNumber: '0012345678901234',
  });
  await hr.post(`/employees/${ids.e2}/salaries`, { effectiveFrom: `${year - 1}-01-01`, basicSalary: 40000, items: [], paymentMethod: 'CASH' });
  // The leave type existed last year, so its unused days can be carried forward.
  ids.annual = (await t.prisma.leaveType.create({ data: { organizationId: org.organizationId, name: 'Annual', code: 'AL', daysPerYear: 14, createdAt: day(`${year - 1}-01-01`) } })).id;
  ids.unpaid = (await hr.post('/leave-types', { name: 'Unpaid', code: 'UL', daysPerYear: 0, isPaid: false })).body.id;
});
afterAll(() => t.close());

const balance = async () => (await teacher.get('/leave-requests/balances')).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'AL');
const loan = async () => (await finance.get('/staff-loans')).body.items.find((l: { id: string }) => l.id === ids.loan);
const slip = async (runId: string, employeeId: string) => (await finance.get(`/payroll-runs/${runId}`)).body.payslips.find((p: { employeeId: string }) => p.employeeId === employeeId);

describe('leave: half days and carry-forward', () => {
  it('carries last year’s unused days up to the limit', async () => {
    expect(await balance()).toMatchObject({ allowed: 14, carried: 0, remaining: 14 });
    expect((await hr.patch(`/leave-types/${ids.annual}`, { carryForwardDays: 20 })).status).toBe(400);
    expect((await hr.patch(`/leave-types/${ids.annual}`, { carryForwardDays: 5 })).body).toMatchObject({ carryForwardDays: 5, isPaid: true, daysPerYear: 14 });
    expect(await balance()).toMatchObject({ allowed: 19, carried: 5, remaining: 19 });
    const last = `${year - 1}-03-03`;
    const user = await t.prisma.user.findFirstOrThrow({ where: { organizationId: org.organizationId } });
    await t.prisma.leaveRequest.create({ data: { organizationId: org.organizationId, campusId: org.campuses.a, employeeId: ids.e1, leaveTypeId: ids.annual, startDate: day(last), endDate: day(addDays(last, 14)), days: 11, status: 'APPROVED', reason: 'Last year', requestedById: user.id, decidedById: user.id, decidedAt: new Date() } });
    expect(await balance()).toMatchObject({ allowed: 17, carried: 3 });
  });

  it('a half day covers one date and counts 0.5', async () => {
    const body = { leaveTypeId: ids.annual, startDate: W[1], endDate: W[1], isHalfDay: true, reason: 'Dentist visit' };
    expect((await teacher.post('/leave-requests', { ...body, endDate: W[2] })).status).toBe(400);
    const r = await teacher.post('/leave-requests', body);
    expect(r.body).toMatchObject({ days: 0.5, isHalfDay: true });
    expect((await hr.post(`/leave-requests/${r.body.id}/decision`, { decision: 'APPROVED' })).body).toMatchObject({ status: 'APPROVED', days: 0.5 });
    expect(await balance()).toMatchObject({ approved: 0.5, remaining: 16.5 });
    // An unpaid half day costs half a day's pay.
    const u = await hr.post('/leave-requests', { employeeId: ids.e2, leaveTypeId: ids.unpaid, startDate: W[0], endDate: W[0], isHalfDay: true, reason: 'Personal errand' });
    expect((await hr2.post(`/leave-requests/${u.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(201);
  });
});

describe('overtime, tax and loans in payroll', () => {
  it('overtime is approved by someone else', async () => {
    expect((await hr.put('/payroll-setup/settings', { hoursPerDay: 8, overtimeMultiplier: 2 })).status).toBe(200);
    expect((await finance.put('/payroll-setup/settings', { hoursPerDay: 8, overtimeMultiplier: 5 })).status).toBe(403);
    const body = { employeeId: ids.e1, date: `${month}-01`, hours: 4, reason: 'Exam hall duty' };
    expect((await teacher.post('/overtime', body)).status).toBe(403);
    expect((await hr.post('/overtime', { ...body, date: addDays(today, 1) })).status).toBe(400);
    expect((await hr.post('/overtime', { ...body, hours: 1.1 })).status).toBe(400);
    const r = await hr.post('/overtime', body);
    expect(r.body).toMatchObject({ status: 'PENDING', hours: 4 });
    ids.overtime = r.body.id;
    expect((await hr.post('/overtime', body)).status).toBe(409);
    expect((await hr.post(`/overtime/${ids.overtime}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await hr2.post(`/overtime/${ids.overtime}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
  });

  it('tax tables are validated and never overlap', async () => {
    const table = { name: 'Tax year', startDate: `${year}-01-01`, endDate: `${year}-12-31`, slabs: [{ from: 0, rate: 0 }, { from: 600000, rate: 5 }, { from: 1200000, rate: 15 }] };
    expect((await hr.post('/payroll-setup/tax-tables', { ...table, slabs: [{ from: 10, rate: 5 }] })).status).toBe(400);
    const r = await hr.post('/payroll-setup/tax-tables', table);
    expect(r.status).toBe(201);
    ids.tax = r.body.id;
    expect((await hr.post('/payroll-setup/tax-tables', { ...table, name: 'Again', startDate: `${year}-06-01`, endDate: `${year + 1}-05-31` })).status).toBe(409);
  });

  it('a loan is approved and paid out by someone else, and posted to the books', async () => {
    const body = { employeeId: ids.e1, amount: 10000, installment: 4000, firstPeriod: month, reason: 'Medical advance' };
    expect((await hr.post('/staff-loans', { ...body, installment: 20000 })).status).toBe(400);
    expect((await finance.post('/staff-loans', body)).status).toBe(403);
    ids.loan = (await hr.post('/staff-loans', body)).body.id;
    expect((await hr.post(`/staff-loans/${ids.loan}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await finance.post(`/staff-loans/${ids.loan}/pay-out`, { paidOn: today, method: 'CASH' })).status).toBe(409); // not approved yet
    expect((await finance.post(`/staff-loans/${ids.loan}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    const both = await Promise.all([1, 2].map(() => finance.post(`/staff-loans/${ids.loan}/pay-out`, { paidOn: today, method: 'CASH' })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await loan()).toMatchObject({ status: 'PAID_OUT', balance: 10000 });
    await expect(t.prisma.staffLoan.update({ where: { id: ids.loan }, data: { amount: 1 } })).rejects.toThrow(/fixed once requested/);
  });

  it('payroll pays overtime, taxes by slab and deducts the instalment', async () => {
    const run = await hr.post('/payroll-runs', { campusId: org.campuses.a, period: month });
    expect(run.status).toBe(201);
    ids.run = run.body.id;
    const overtime = cents((90000 / (W.length * 8)) * 2 * 4);
    const tax = cents(2500 + cents(overtime * 0.15)); // 1,200,000 a year is 30,000 tax; overtime falls in the 15% slab
    const s1 = await slip(ids.run, ids.e1);
    expect(s1).toMatchObject({ unpaidDays: 0, grossPay: cents(105000 + overtime), totalDeductions: cents(tax + 4000), netPay: cents(105000 + overtime - tax - 4000) });
    expect(s1.lines.map((l: { name: string }) => l.name)).toEqual(['Basic salary', 'House rent', 'Medical', 'Overtime (4 h)', 'Income tax', expect.stringMatching(/^Loan LN-/)]);
    expect(await slip(ids.run, ids.e2)).toMatchObject({ unpaidDays: 0.5, unpaidDeduction: cents((40000 * 0.5) / W.length) });
    expect((await loan()).balance).toBe(10000); // a draft takes nothing yet
  });

  it('finalizing repays the loan in the books; reversing restores it', async () => {
    expect((await finance.post(`/payroll-runs/${ids.run}/export`, { kind: 'BANK' })).status).toBe(409); // still a draft
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(201);
    expect(await loan()).toMatchObject({ repaid: 4000, balance: 6000 });
    const account = async (code: string) => (await finance.get(`/finance/trial-balance?asOf=${monthRange(month).endDate}`)).body.rows.find((r: { account: { code: string } }) => r.account.code === code);
    expect(await account('1200')).toMatchObject({ debit: 6000 });
    expect((await hr2.post(`/overtime/${ids.overtime}/cancel`)).status).toBe(409); // month is locked
    await expect(t.prisma.staffLoanRepayment.deleteMany({ where: { loanId: ids.loan } })).rejects.toThrow(/finalized/);
    expect((await finance.post(`/payroll-runs/${ids.run}/reverse`, { reason: 'Loan repaid directly' })).status).toBe(201);
    expect(await loan()).toMatchObject({ repaid: 0, balance: 10000 });
    expect(await account('1200')).toMatchObject({ debit: 10000 });
  });

  it('money paid back directly is never deducted twice', async () => {
    ids.run = (await hr.post('/payroll-runs', { campusId: org.campuses.a, period: month })).body.id;
    expect((await finance.post(`/staff-loans/${ids.loan}/repayments`, { amount: 10001, paidOn: today, method: 'CASH' })).status).toBe(400);
    expect((await finance.post(`/staff-loans/${ids.loan}/repayments`, { amount: 8000, paidOn: today, method: 'CASH' })).body).toMatchObject({ repaid: 8000, balance: 2000 });
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(409); // the draft still takes 4,000
    await hr.post(`/payroll-runs/${ids.run}/recalculate`);
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(201);
    expect(await loan()).toMatchObject({ repaid: 10000, balance: 0, canRepay: false });
  });

  it('exports the bank file and the register to payroll staff only, and audits them', async () => {
    expect((await teacher.post(`/payroll-runs/${ids.run}/export`, { kind: 'BANK' })).status).toBe(403);
    const net = (await slip(ids.run, ids.e1)).netPay as number;
    const bank = await finance.post(`/payroll-runs/${ids.run}/export`, { kind: 'BANK' });
    expect(bank.headers['content-disposition']).toMatch(/PR-\d{4}-\d{4}-bank\.csv/);
    const lines = bank.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(2); // the clerk is paid in cash
    expect(lines[1]).toContain(`Ayesha T,0012345678901234,City Bank,${net.toFixed(2)},PR-`);
    const register = await finance.post(`/payroll-runs/${ids.run}/export`, { kind: 'REGISTER' });
    expect(register.text).toContain("'=Cash Clerk");
    expect(register.text).not.toContain('0012345678901234');
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: 'payroll' } });
    expect(audit.filter((a) => a.action === 'EXPORT')).toHaveLength(2);
    expect(JSON.stringify(audit.filter((a) => a.entityType === 'StaffLoan'))).not.toMatch(/10000|4000/);
  });
});
