import { monthRange, workingDates } from '@school/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

// Leave encashment and one-off bonuses, paid through the payroll of the current month.

let t: TestApp;
let org: OrgFixture;
let hr: Client; // requests encashments, adds bonuses, prepares payroll
let hr2: Client; // approves encashments
let hrB: Client; // HR manager of campus B only
let finance: Client; // finalizes payroll
let teacher: Client; // linked to employee e1
let hrUserId = '';

const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
const today = todayIso();
const month = today.slice(0, 7);
const year = Number(today.slice(0, 4));
const W = workingDates(monthRange(month), MON_FRI, []); // this org has no holidays
const cents = (n: number) => Math.round(n * 100 + 1e-6) / 100;
const ids = {} as Record<'e1' | 'e2' | 'al' | 'cl' | 'enc' | 'enc2' | 'bonus' | 'gift' | 'run', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const A = org.campuses.a;
  const hrUser = await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: A }]);
  hrUserId = hrUser.id;
  hr = await loginAs(t.app, hrUser.email);
  hr2 = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: A }])).email);
  hrB = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: org.campuses.b }])).email);
  finance = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'finance_manager', campusId: A }])).email);
  const teacherUser = await createUser(t.prisma, org, [{ role: 'teacher', campusId: A }]);
  teacher = await loginAs(t.app, teacherUser.email);
  const employee = async (over: object) => (await hr.post('/employees', { campusId: A, gender: 'FEMALE', joinDate: `${year - 2}-01-10`, ...over })).body.id as string;
  ids.e1 = await employee({ firstName: 'Sana', lastName: 'Teacher', userId: teacherUser.id });
  ids.e2 = await employee({ firstName: 'Omar', lastName: 'Clerk' });
  const rent = (await hr.post('/pay-components', { name: 'House rent', code: 'HRA', type: 'EARNING' })).body.id as string;
  await hr.post(`/employees/${ids.e1}/salaries`, { effectiveFrom: `${year - 1}-01-01`, basicSalary: 90000, items: [{ componentId: rent, amount: 10000 }], paymentMethod: 'CASH' });
  await hr.post(`/employees/${ids.e2}/salaries`, { effectiveFrom: `${year - 1}-01-01`, basicSalary: 40000, items: [], paymentMethod: 'CASH' });
  // 100,000 taxable a month = 1,200,000 a year: 2,500 a month, and anything on top is in the 15% slab.
  const table = { name: 'Tax year', startDate: `${year}-01-01`, endDate: `${year}-12-31`, slabs: [{ from: 0, rate: 0 }, { from: 600000, rate: 5 }, { from: 1200000, rate: 15 }] };
  expect((await hr.post('/payroll-setup/tax-tables', table)).status).toBe(201);
});
afterAll(() => t.close());

const balance = async () => (await teacher.get(`/leave-requests/balances?year=${year}`)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'AL');
const encashment = async (id: string) => (await hr.get('/leave-encashments')).body.items.find((e: { id: string }) => e.id === id);
const slip = async (employeeId: string) => (await finance.get(`/payroll-runs/${ids.run}`)).body.payslips.find((p: { employeeId: string }) => p.employeeId === employeeId);

describe('leave encashment', () => {
  it('is off by default and only for paid leave, up to the yearly allowance', async () => {
    expect((await hr.post('/leave-types', { name: 'Odd', code: 'OD', daysPerYear: 0, isPaid: false, allowsEncashment: true })).status).toBe(400);
    expect((await hr.post('/leave-types', { name: 'Odd', code: 'OD', daysPerYear: 4, allowsEncashment: true, maxEncashDays: 5 })).status).toBe(400);
    ids.cl = (await hr.post('/leave-types', { name: 'Casual leave', code: 'CL', daysPerYear: 10 })).body.id;
    const al = await hr.post('/leave-types', { name: 'Annual leave', code: 'AL', daysPerYear: 14, allowsEncashment: true, maxEncashDays: 5 });
    expect(al.body).toMatchObject({ allowsEncashment: true, maxEncashDays: 5 });
    ids.al = al.body.id;
    expect((await hr.get('/leave-types')).body.items.find((x: { id: string }) => x.id === ids.cl)).toMatchObject({ allowsEncashment: false, maxEncashDays: null });
    expect((await hr.patch(`/leave-types/${ids.cl}`, { allowsEncashment: true, maxEncashDays: 2 })).body).toMatchObject({ allowsEncashment: true, maxEncashDays: 2 });
    expect((await hr.patch(`/leave-types/${ids.cl}`, { maxEncashDays: 20 })).status).toBe(400); // above the 10 days a year
    // Turning encashment off clears the limit.
    expect((await hr.patch(`/leave-types/${ids.cl}`, { allowsEncashment: false })).body).toMatchObject({ allowsEncashment: false, maxEncashDays: null });
  });

  it('is requested by HR and approved by someone else, never the requester or the employee', async () => {
    const body = { employeeId: ids.e1, leaveTypeId: ids.al, days: 3, reason: 'Unused annual leave' };
    expect((await teacher.post('/leave-encashments', body)).status).toBe(404); // self-service users can't request it
    expect((await hrB.post('/leave-encashments', body)).status).toBe(404); // other campus
    expect((await hr.post('/leave-encashments', { ...body, leaveTypeId: ids.cl })).status).toBe(400);
    expect((await hr.post('/leave-encashments', { ...body, days: 0.3 })).status).toBe(400);
    expect((await hr.post('/leave-encashments', { ...body, days: 6 })).status).toBe(409); // above the 5-day limit
    const r = await hr.post('/leave-encashments', body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'PENDING', days: 3, year, canApprove: false, canCancel: true });
    ids.enc = r.body.id;
    expect(await balance()).toMatchObject({ allowed: 14, encashed: 0, encashPending: 3, remaining: 11 });

    expect((await hr.post(`/leave-encashments/${ids.enc}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await teacher.post(`/leave-encashments/${ids.enc}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await hrB.post(`/leave-encashments/${ids.enc}/decision`, { decision: 'APPROVED' })).status).toBe(404);
    const ok = await hr2.post(`/leave-encashments/${ids.enc}/decision`, { decision: 'APPROVED' });
    expect(ok.body).toMatchObject({ status: 'APPROVED', fromPeriod: month });
    expect((await hr2.post(`/leave-encashments/${ids.enc}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    expect(await balance()).toMatchObject({ encashed: 3, encashPending: 0, remaining: 11 });

    // 3 + 3 is over the yearly encashment limit of 5.
    expect((await hr.post('/leave-encashments', { ...body, days: 3 })).status).toBe(409);
    const second = await hr.post('/leave-encashments', { ...body, days: 2, reason: 'More unused days' });
    ids.enc2 = second.body.id;
    expect((await hr2.post(`/leave-encashments/${ids.enc2}/decision`, { decision: 'REJECTED' })).status).toBe(400); // needs a reason
    expect((await hr2.post(`/leave-encashments/${ids.enc2}/decision`, { decision: 'REJECTED', note: 'Budget' })).body.status).toBe('REJECTED');

    // The database refuses an approval by the requester even without the API.
    const third = (await hr.post('/leave-encashments', { ...body, days: 1, reason: 'One more day' })).body.id as string;
    await expect(t.prisma.leaveEncashment.update({ where: { id: third }, data: { status: 'APPROVED', decidedById: hrUserId, decidedAt: new Date(), fromPeriod: month } })).rejects.toThrow();
    await expect(t.prisma.leaveEncashment.delete({ where: { id: third } })).rejects.toThrow();
    expect((await hr.post(`/leave-encashments/${third}/cancel`, { reason: 'Asked by mistake' })).body.status).toBe('CANCELLED');

    // The teacher sees their own encashments, without approval rights.
    const mine = await teacher.get('/leave-encashments');
    expect(mine.body.items.map((e: { id: string }) => e.id).sort()).toEqual([ids.enc, ids.enc2, third].sort());
    expect(mine.body.items.every((e: { canApprove: boolean }) => !e.canApprove)).toBe(true);
  });
});

describe('one-off bonuses', () => {
  it('need payroll:create, a positive amount and an employee in scope', async () => {
    const body = { employeeId: ids.e1, period: month, amount: 10000, reason: 'Year-end bonus' };
    expect((await teacher.post('/payroll-bonuses', body)).status).toBe(403);
    expect((await teacher.get('/payroll-bonuses')).status).toBe(403);
    expect((await hrB.post('/payroll-bonuses', body)).status).toBe(404);
    expect((await hr.post('/payroll-bonuses', { ...body, amount: 0 })).status).toBe(400);
    expect((await hr.post('/payroll-bonuses', { ...body, amount: -5 })).status).toBe(400);
    expect((await hr.post('/payroll-bonuses', { ...body, reason: '' })).status).toBe(400);
    const r = await hr.post('/payroll-bonuses', body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ amount: 10000, isTaxable: true, locked: false });
    ids.bonus = r.body.id;
    ids.gift = (await hr.post('/payroll-bonuses', { ...body, amount: 5000, reason: 'Eid gift', isTaxable: false })).body.id;
    expect((await hr.get(`/payroll-bonuses?period=${month}`)).body.items).toHaveLength(2);
    expect((await hrB.get('/payroll-bonuses')).body.items).toHaveLength(0);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'PayrollBonus' } });
    expect(audit).toHaveLength(2);
  });
});

describe('payroll pays encashments and bonuses', () => {
  const enc = cents((90000 * 3) / W.length);

  it('adds them as earning lines and taxes the taxable ones on top', async () => {
    const run = await hr.post('/payroll-runs', { campusId: org.campuses.a, period: month });
    expect(run.status).toBe(201);
    ids.run = run.body.id;
    const tax = cents(2500 + cents((enc + 10000) * 0.15));
    const gross = cents(100000 + enc + 15000);
    const s1 = await slip(ids.e1);
    expect(s1).toMatchObject({ grossPay: gross, totalDeductions: tax, netPay: cents(gross - tax) });
    expect(s1.lines.map((l: { name: string }) => l.name)).toEqual(['Basic salary', 'House rent', 'Leave encashment: Annual leave (3 days)', 'Bonus: Year-end bonus', 'Bonus: Eid gift', 'Income tax']);
    expect(s1.lines.find((l: { name: string }) => l.name.startsWith('Leave encashment')).amount).toBe(enc);
    expect(await slip(ids.e2)).toMatchObject({ grossPay: 40000, netPay: 40000 });
    // Employees don't see a draft payslip.
    expect((await teacher.get(`/payslips/${s1.id}`)).status).toBe(404);
    expect((await encashment(ids.enc)).inDraft).toMatchObject({ runId: ids.run, amount: enc });
  });

  it('picks up bonus changes when the draft is recalculated, and refuses to finalize a stale draft', async () => {
    expect((await hr.delete(`/payroll-bonuses/${ids.gift}`)).status).toBe(204);
    await hr.post('/payroll-bonuses', { employeeId: ids.e1, period: month, amount: 2000, reason: 'Exam duty', isTaxable: false });
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(409);
    expect((await hr.post(`/payroll-runs/${ids.run}/recalculate`)).status).toBe(201);
    const s1 = await slip(ids.e1);
    expect(s1.grossPay).toBe(cents(100000 + enc + 12000));
    expect(s1.lines.map((l: { name: string }) => l.name)).toContain('Bonus: Exam duty');
    expect(s1.lines.map((l: { name: string }) => l.name)).not.toContain('Bonus: Eid gift');
  });

  it('locks bonuses and the encashment once payroll is finalized', async () => {
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(201);
    // The employee's finalized payslip shows the extra lines.
    const s1 = await slip(ids.e1);
    const own = await teacher.get(`/payslips/${s1.id}`);
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ grossPay: s1.grossPay, netPay: s1.netPay });
    expect(JSON.stringify(own.body)).toContain('Bonus: Exam duty');
    expect((await hr.post('/payroll-bonuses', { employeeId: ids.e1, period: month, amount: 100, reason: 'Late addition' })).status).toBe(409);
    expect((await hr.delete(`/payroll-bonuses/${ids.bonus}`)).status).toBe(409);
    expect((await hr.get(`/payroll-bonuses?period=${month}`)).body.items.every((b: { locked: boolean; canRemove: boolean }) => b.locked && !b.canRemove)).toBe(true);
    await expect(t.prisma.payrollBonus.delete({ where: { id: ids.bonus } })).rejects.toThrow(/finalized/);
    await expect(t.prisma.payrollBonus.update({ where: { id: ids.bonus }, data: { amount: 1 } })).rejects.toThrow(/cannot be edited/);

    const e = await encashment(ids.enc);
    expect(e).toMatchObject({ status: 'APPROVED', canCancel: false, inDraft: null, paidIn: { runId: ids.run, amount: enc } });
    expect((await hr.post(`/leave-encashments/${ids.enc}/cancel`, { reason: 'Too late' })).status).toBe(409);
    await expect(t.prisma.leaveEncashment.update({ where: { id: ids.enc }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: hrUserId, cancelReason: 'x' } })).rejects.toThrow(/paid in a finalized payroll/);
    await expect(t.prisma.leaveEncashmentPayment.deleteMany({ where: { encashmentId: ids.enc } })).rejects.toThrow();
  });

  it('reversing the payroll makes the encashment due again', async () => {
    expect((await finance.post(`/payroll-runs/${ids.run}/reverse`, { reason: 'Wrong month' })).status).toBe(201);
    expect(await encashment(ids.enc)).toMatchObject({ paidIn: null, canCancel: true });
    const again = await hr.post('/payroll-runs', { campusId: org.campuses.a, period: month });
    expect(again.status).toBe(201);
    ids.run = again.body.id;
    expect((await slip(ids.e1)).lines.find((l: { name: string }) => l.name.startsWith('Leave encashment')).amount).toBe(enc);
  });
});
