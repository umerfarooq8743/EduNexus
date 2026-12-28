import { monthRange, weekdayOf, workingDates } from '@school/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let hr: Client; // HR manager, campus A (linked to employee E2)
let hr2: Client; // second HR manager, campus A
let hrB: Client; // HR manager, campus B
let finance: Client; // finance manager, campus A: approves payroll
let teacher: Client; // teacher, campus A (linked to employee E1)
let teacherUserId = '';
let hrUserId = '';

const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
const today = todayIso();
const thisMonth = today.slice(0, 7);
const prevMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7);
const prev = monthRange(prevMonth);
const W = workingDates(prev, MON_FRI, []); // working dates of last month (no holidays in this org)
const future = workingDates({ startDate: addDays(today, 7), endDate: addDays(today, 30) }, MON_FRI, []);
const nextMonth = addDays(`${thisMonth}-01`, 40).slice(0, 7);
// Two consecutive future working days in the same calendar year (leave can't span years).
const pairAt = future.findIndex((d, i) => future[i + 1] !== undefined && d.slice(0, 4) === future[i + 1]!.slice(0, 4));
const [f1, f2] = [future[pairAt]!, future[pairAt + 1]!];
let lastSaturday = addDays(today, -1);
while (weekdayOf(lastSaturday) !== 'SAT') lastSaturday = addDays(lastSaturday, -1);

const ids = {} as Record<'e1' | 'e2' | 'e3' | 'hra' | 'pf' | 'cl' | 'ul' | 'clReq' | 'hrLeave' | 'run' | 'run2' | 'slipE1' | 'slipE2', string>;
const cents = (n: number) => Math.round(n * 100) / 100;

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
  teacherUserId = teacherUser.id;
  teacher = await loginAs(t.app, teacherUser.email);
});
afterAll(() => t.close());

const employee = (over: object) => ({ campusId: org.campuses.a, gender: 'FEMALE', joinDate: addDays(prev.startDate, -400), ...over });

describe('employees', () => {
  it('are numbered, campus-scoped and permission-checked', async () => {
    expect((await teacher.post('/employees', employee({ firstName: 'No', lastName: 'Way' }))).status).toBe(403);
    const e1 = await hr.post('/employees', employee({ firstName: 'Ayesha', lastName: 'Teacher', userId: teacherUserId, email: 'AYESHA@school.test' }));
    expect(e1.status).toBe(201);
    expect(e1.body.employeeNumber).toMatch(/^EMP-\d{4}-\d{4}$/);
    expect(e1.body.email).toBe('ayesha@school.test');
    ids.e1 = e1.body.id;
    ids.e2 = (await hr.post('/employees', employee({ firstName: 'Bilal', lastName: 'Clerk', gender: 'MALE', userId: hrUserId }))).body.id;
    // E3 joins in the middle of last month: paid for the days employed.
    ids.e3 = (await hr.post('/employees', employee({ firstName: 'Chand', lastName: 'Joiner', joinDate: W[10] }))).body.id;
    expect((await hr.post('/employees', employee({ firstName: 'Linked', lastName: 'Twice', userId: teacherUserId }))).status).toBe(409);
    // Another campus is out of scope both ways.
    expect((await hr.post('/employees', employee({ campusId: org.campuses.b, firstName: 'B', lastName: 'Side' }))).status).toBe(404);
    expect((await hrB.get(`/employees/${ids.e1}`)).status).toBe(404);
    const list = await hr.get('/employees?search=ayesha');
    expect(list.body.items.map((e: { id: string }) => e.id)).toEqual([ids.e1]);
    expect((await hr.get(`/employees/${ids.e1}`)).body).toMatchObject({ canViewPay: true, canEditPay: true, user: { id: teacherUserId } });
  });

  it('record leaving with a date and reason, and are only deleted without history', async () => {
    const temp = (await hr.post('/employees', employee({ firstName: 'Temp', lastName: 'Hire' }))).body.id as string;
    expect((await hr.post(`/employees/${temp}/status`, { status: 'RESIGNED' })).status).toBe(400);
    const left = await hr.post(`/employees/${temp}/status`, { status: 'RESIGNED', leftOn: today, reason: 'Moved to another city' });
    expect(left.status).toBe(201);
    expect(left.body).toMatchObject({ status: 'RESIGNED', leftOn: today });
    expect((await hr.post(`/employees/${temp}/status`, { status: 'RESIGNED', leftOn: today, reason: 'Moved again' })).status).toBe(409);
    expect((await hr.post(`/employees/${temp}/status`, { status: 'ACTIVE' })).body).toMatchObject({ status: 'ACTIVE', leftOn: null });
    expect((await hr.delete(`/employees/${temp}`)).status).toBe(204);
  });
});

describe('pay components and salaries', () => {
  it('are payroll data: configured by HR, hidden from others, and append-only', async () => {
    expect((await finance.post('/pay-components', { name: 'House rent', code: 'HRA', type: 'EARNING' })).status).toBe(403);
    ids.hra = (await hr.post('/pay-components', { name: 'House rent', code: 'hra', type: 'EARNING', sortOrder: 1 })).body.id;
    ids.pf = (await hr.post('/pay-components', { name: 'Provident fund', code: 'PF', type: 'DEDUCTION', sortOrder: 2 })).body.id;
    expect((await teacher.get(`/employees/${ids.e1}/salaries`)).status).toBe(403);

    const from = addDays(prev.startDate, -60);
    const s1 = { effectiveFrom: from, basicSalary: 50000, items: [{ componentId: ids.hra, amount: 10000 }, { componentId: ids.pf, amount: 2000 }], bankName: 'City Bank', accountNumber: 'PK36CITY0000001234567' };
    expect((await hr.post(`/employees/${ids.e1}/salaries`, s1)).status).toBe(201);
    expect((await hr.post(`/employees/${ids.e1}/salaries`, s1)).status).toBe(409);
    expect((await hr.post(`/employees/${ids.e2}/salaries`, { effectiveFrom: from, basicSalary: 40000, items: [], paymentMethod: 'CASH' })).status).toBe(201);
    expect((await hr.post(`/employees/${ids.e3}/salaries`, { effectiveFrom: W[10], basicSalary: 30000, items: [], paymentMethod: 'CASH' })).status).toBe(201);
    expect((await hr.post(`/employees/${ids.e3}/salaries`, { effectiveFrom: addDays(W[10]!, -1), basicSalary: 1, items: [], paymentMethod: 'CASH' })).status).toBe(400);

    const list = await finance.get(`/employees/${ids.e1}/salaries`);
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({ gross: 60000, fixedDeductions: 2000, net: 58000, isCurrent: true, used: false });
    await expect(t.prisma.$executeRaw`UPDATE employee_salaries SET basic_salary = 1 WHERE employee_id = ${ids.e1}::uuid`).rejects.toThrow(/new revision/);
    // Salary amounts and bank details never reach the audit log.
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'EmployeeSalary' } });
    expect(audit).toHaveLength(3);
    expect(JSON.stringify(audit)).not.toMatch(/50000|PK36CITY/);
  });
});

describe('staff attendance', () => {
  it('follows the calendar and permission rules', async () => {
    const reg = await hr.get(`/staff-attendance/register?campusId=${org.campuses.a}&date=${today}`);
    expect(reg.status).toBe(200);
    expect(reg.body.employees.map((r: { employee: { id: string } }) => r.employee.id)).toEqual(expect.arrayContaining([ids.e1, ids.e2, ids.e3]));
    const mark = (date: string, records: object[]) => hr.put('/staff-attendance', { campusId: org.campuses.a, date, records });
    expect((await mark(addDays(today, 1), [{ employeeId: ids.e1, status: 'PRESENT' }])).status).toBe(400);
    expect((await mark(lastSaturday, [{ employeeId: ids.e1, status: 'PRESENT' }])).status).toBe(400);
    expect((await mark(W[0]!, [{ employeeId: ids.e1, status: 'ON_LEAVE' }])).status).toBe(400); // no approved leave
    expect((await mark(W[0]!, [{ employeeId: ids.e3, status: 'PRESENT' }])).status).toBe(400); // not joined yet
    expect((await teacher.put('/staff-attendance', { campusId: org.campuses.a, date: today, records: [{ employeeId: ids.e1, status: 'PRESENT' }] })).status).toBe(403);
    expect((await hrB.put('/staff-attendance', { campusId: org.campuses.a, date: W[0], records: [{ employeeId: ids.e1, status: 'PRESENT' }] })).status).toBe(404);

    expect((await mark(W[0]!, [{ employeeId: ids.e1, status: 'ABSENT' }, { employeeId: ids.e2, status: 'PRESENT', checkIn: '08:00', checkOut: '14:30' }])).status).toBe(200);
    expect((await mark(W[1]!, [{ employeeId: ids.e1, status: 'HALF_DAY' }, { employeeId: ids.e2, status: 'LATE', checkIn: '08:40' }])).status).toBe(200);
    // Re-marking a day updates the record instead of duplicating it.
    expect((await mark(W[1]!, [{ employeeId: ids.e1, status: 'HALF_DAY', note: 'Doctor visit' }])).status).toBe(200);
    expect(await t.prisma.staffAttendance.count({ where: { employeeId: ids.e1 } })).toBe(2);

    const report = await hr.get(`/staff-attendance/report?campusId=${org.campuses.a}&period=${prevMonth}`);
    const row = (id: string) => report.body.items.find((r: { employee: { id: string } }) => r.employee.id === id);
    expect(row(ids.e1)).toMatchObject({ workingDays: W.length, ABSENT: 1, HALF_DAY: 1, unmarked: W.length - 2 });
    expect(row(ids.e3).workingDays).toBe(W.length - 10);
  });
});

describe('leave', () => {
  it('self-service requests respect balances, overlaps and separation of duties', async () => {
    expect((await teacher.post('/leave-types', { name: 'Casual', code: 'CL', daysPerYear: 10 })).status).toBe(403);
    ids.cl = (await hr.post('/leave-types', { name: 'Casual leave', code: 'CL', daysPerYear: 10, isPaid: true })).body.id;
    ids.ul = (await hr.post('/leave-types', { name: 'Unpaid leave', code: 'UL', daysPerYear: 0, isPaid: false })).body.id;

    // The teacher applies for themself (no employeeId): weekend days aren't counted.
    const req = await teacher.post('/leave-requests', { leaveTypeId: ids.cl, startDate: f1, endDate: f2, reason: 'Family wedding' });
    expect(req.status).toBe(201);
    expect(req.body).toMatchObject({ days: 2, status: 'PENDING', employee: { id: ids.e1 } });
    ids.clReq = req.body.id;
    expect((await teacher.post('/leave-requests', { leaveTypeId: ids.cl, startDate: f2, endDate: f2, reason: 'Overlapping days' })).status).toBe(409);
    // A one-day allowance: asking for two days is refused.
    const sl = (await hr.post('/leave-types', { name: 'Short leave', code: 'SL', daysPerYear: 1 })).body.id as string;
    expect((await teacher.post('/leave-requests', { leaveTypeId: sl, startDate: W[5], endDate: W[6], reason: 'Too many days' })).status).toBe(409);
    // Teachers can't apply for colleagues or see campus requests.
    expect((await teacher.post('/leave-requests', { employeeId: ids.e2, leaveTypeId: ids.cl, startDate: f1, endDate: f1, reason: 'For a colleague' })).status).toBe(404);
    const mine = await teacher.get('/leave-requests');
    expect(mine.body.items.every((r: { employee: { id: string } }) => r.employee.id === ids.e1)).toBe(true);
    expect(mine.body.items[0]).toMatchObject({ canApprove: false, canCancel: true });

    // The balance for the leave's own year: near year-end the requested days fall in January.
    const bal = await teacher.get(`/leave-requests/balances?year=${f1.slice(0, 4)}`);
    expect(bal.body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CL')).toMatchObject({ allowed: 10, approved: 0, pending: 2, remaining: 8 });

    // HR applies for their own leave and can't approve it; a colleague can.
    const own = await hr.post('/leave-requests', { leaveTypeId: ids.cl, startDate: f1, endDate: f1, reason: 'Personal errand' });
    ids.hrLeave = own.body.id;
    expect((await hr.post(`/leave-requests/${ids.hrLeave}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await teacher.post(`/leave-requests/${ids.clReq}/decision`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await hr2.post(`/leave-requests/${ids.hrLeave}/decision`, { decision: 'REJECTED' })).status).toBe(400); // reason needed
    expect((await hr2.post(`/leave-requests/${ids.hrLeave}/decision`, { decision: 'REJECTED', note: 'Exams that week' })).body.status).toBe('REJECTED');

    expect((await hr.post(`/leave-requests/${ids.clReq}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    expect((await hr2.post(`/leave-requests/${ids.clReq}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    // Approved future leave can be withdrawn with a reason.
    const cancelled = await teacher.post(`/leave-requests/${ids.clReq}/cancel`, { reason: 'Wedding postponed' });
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Wedding postponed' });

    // Back-dated unpaid leave last month: Bilal (E2, the HR manager's own record) applies; only a colleague may approve.
    const ul = await hr.post('/leave-requests', { leaveTypeId: ids.ul, startDate: W[2], endDate: W[2], reason: 'Unpaid personal day' });
    expect(ul.status).toBe(201);
    expect(ul.body.employee.id).toBe(ids.e2);
    expect((await hr.post(`/leave-requests/${ul.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403); // own leave
    expect((await finance.post(`/leave-requests/${ul.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(403); // no leave:approve
    expect((await hr2.post(`/leave-requests/${ul.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    // The register now shows the leave, and "on leave" can be marked for that day.
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[2], records: [{ employeeId: ids.e2, status: 'ON_LEAVE' }] })).status).toBe(200);
    // The database refuses overlapping live requests even without the API's check.
    await expect(
      t.prisma.leaveRequest.create({
        data: { organizationId: org.organizationId, campusId: org.campuses.a, employeeId: ids.e2, leaveTypeId: ids.ul, startDate: new Date(`${W[2]}T00:00:00Z`), endDate: new Date(`${W[2]}T00:00:00Z`), days: 1, reason: 'Duplicate', requestedById: hrUserId },
      }),
    ).rejects.toThrow(/leave_requests_no_overlap/);
  });
});

describe('payroll', () => {
  it('calculates pay from salaries, attendance and unpaid leave', async () => {
    expect((await finance.post('/payroll-runs', { campusId: org.campuses.a, period: prevMonth })).status).toBe(403);
    expect((await hr.post('/payroll-runs', { campusId: org.campuses.a, period: nextMonth })).status).toBe(400);
    const run = await hr.post('/payroll-runs', { campusId: org.campuses.a, period: prevMonth });
    expect(run.status).toBe(201);
    expect(run.body).toMatchObject({ status: 'DRAFT', employeeCount: 3, workingDays: W.length });
    expect(run.body.number).toMatch(/^PR-\d{4}-\d{4}$/);
    ids.run = run.body.id;
    expect((await hr2.post('/payroll-runs', { campusId: org.campuses.a, period: prevMonth })).status).toBe(409);

    const detail = await finance.get(`/payroll-runs/${ids.run}`);
    const slip = (id: string) => detail.body.payslips.find((p: { employeeId: string }) => p.employeeId === id);
    // E1: 1 absent + 1 half day = 1.5 unpaid days of a 60,000 gross; PF 2,000.
    const e1Unpaid = cents((60000 * 1.5) / W.length);
    expect(slip(ids.e1)).toMatchObject({ grossPay: 60000, unpaidDays: 1.5, unpaidDeduction: e1Unpaid, totalDeductions: cents(e1Unpaid + 2000), netPay: cents(60000 - e1Unpaid - 2000) });
    expect(slip(ids.e1).accountNumber).toBe('••••••••4567');
    expect(slip(ids.e1).lines.map((l: { name: string }) => l.name)).toEqual(['Basic salary', 'House rent', 'Unpaid days', 'Provident fund']);
    // E2: one approved unpaid leave day (marked "on leave"); being late costs nothing.
    expect(slip(ids.e2)).toMatchObject({ unpaidDays: 1, unpaidDeduction: cents(40000 / W.length) });
    // E3 joined on the 11th working day: paid for the rest of the month.
    expect(slip(ids.e3)).toMatchObject({ payableDays: W.length - 10, netPay: cents(30000 - (30000 * 10) / W.length) });
    expect(detail.body).toMatchObject({ canFinalize: true, canPay: false });
    expect((await hr.get(`/payroll-runs/${ids.run}`)).body).toMatchObject({ canFinalize: false, canRecalculate: true });
    expect((await teacher.get(`/payroll-runs/${ids.run}`)).status).toBe(403);
    expect((await hrB.get(`/payroll-runs/${ids.run}`)).status).toBe(404);
  });

  it('is finalized by someone else, only from up-to-date figures, and then frozen', async () => {
    expect((await hr.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(403); // HR has no payroll:approve
    // Attendance changes after the draft: the approver must not sign off stale figures.
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[3], records: [{ employeeId: ids.e2, status: 'ABSENT' }] })).status).toBe(200);
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(409);
    expect((await hr.post(`/payroll-runs/${ids.run}/recalculate`)).status).toBe(201);
    const fin = await finance.post(`/payroll-runs/${ids.run}/finalize`);
    expect(fin.status).toBe(201);
    expect(fin.body.status).toBe('FINALIZED');
    expect((await finance.post(`/payroll-runs/${ids.run}/finalize`)).status).toBe(409);
    expect((await hr.post(`/payroll-runs/${ids.run}/recalculate`)).status).toBe(409);
    expect((await hr.delete(`/payroll-runs/${ids.run}`)).status).toBe(409);

    // Attendance and unpaid leave of a finalized month are locked.
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[4], records: [{ employeeId: ids.e1, status: 'ABSENT' }] })).status).toBe(409);
    // The database refuses edits to the payslips and the run.
    await expect(t.prisma.$executeRaw`UPDATE payslips SET net_pay = net_pay + 1 WHERE run_id = ${ids.run}::uuid`).rejects.toThrow(/cannot be edited/);
    await expect(t.prisma.$executeRaw`DELETE FROM payslips WHERE run_id = ${ids.run}::uuid`).rejects.toThrow(/finalized/);
    await expect(t.prisma.$executeRaw`UPDATE payroll_runs SET net_total = 1, gross_total = 1 WHERE id = ${ids.run}::uuid`).rejects.toThrow(/finalized payroll run cannot be changed/);
    await expect(t.prisma.$executeRaw`DELETE FROM payroll_runs WHERE id = ${ids.run}::uuid`).rejects.toThrow(/Only draft/);
  });

  it('posts balanced journals and lets employees see only their own payslips', async () => {
    const run = (await finance.get(`/payroll-runs/${ids.run}`)).body;
    const net = run.netTotal as number;
    const withheld = cents(run.deductionTotal - run.unpaidTotal);
    expect(withheld).toBe(2000); // E1's provident fund
    const tb = (await finance.get(`/finance/trial-balance?asOf=${today}`)).body;
    expect(tb.balanced).toBe(true);
    const row = (code: string) => tb.rows.find((r: { account: { code: string } }) => r.account.code === code);
    expect(row('5000')).toMatchObject({ debit: cents(net + withheld) });
    expect(row('2100')).toMatchObject({ credit: net });
    expect(row('2110')).toMatchObject({ credit: 2000 });

    const mine = await teacher.get('/payslips/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.items).toHaveLength(1);
    ids.slipE1 = mine.body.items[0].id;
    const all = await finance.get(`/payroll-runs/${ids.run}/payslips`);
    expect(all.body).toHaveLength(run.payslips.length);
    expect(all.body[0]).toMatchObject({ periodLabel: expect.any(String) as string, run: { status: 'FINALIZED' }, campus: { name: 'Campus A' } });
    expect(all.body[0].lines.length).toBeGreaterThan(0);
    expect((await teacher.get(`/payroll-runs/${ids.run}/payslips`)).status).toBe(403);
    const own = await teacher.get(`/payslips/${ids.slipE1}`);
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ employeeName: 'Ayesha Teacher', run: { status: 'FINALIZED' } });
    ids.slipE2 = run.payslips.find((p: { employeeId: string }) => p.employeeId === ids.e2).id;
    expect((await teacher.get(`/payslips/${ids.slipE2}`)).status).toBe(404);
    expect((await finance.get(`/payslips/${ids.slipE2}`)).status).toBe(200);
  });

  it('is reversed (not deleted) to correct it; a paid payroll is final', async () => {
    expect((await finance.post(`/payroll-runs/${ids.run}/reverse`, { reason: 'x' })).status).toBe(400);
    const rev = await finance.post(`/payroll-runs/${ids.run}/reverse`, { reason: 'Wrong attendance for Bilal' });
    expect(rev.body).toMatchObject({ status: 'REVERSED', reverseReason: 'Wrong attendance for Bilal' });
    const tb = (await finance.get(`/finance/trial-balance?asOf=${today}`)).body;
    expect(tb.rows.find((r: { account: { code: string } }) => r.account.code === '2100')).toBeUndefined();
    // Reversing unlocks the month: fix attendance, run it again.
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[3], records: [{ employeeId: ids.e2, status: 'PRESENT' }] })).status).toBe(200);
    const again = await hr.post('/payroll-runs', { campusId: org.campuses.a, period: prevMonth });
    expect(again.status).toBe(201);
    ids.run2 = again.body.id;
    expect((await finance.post(`/payroll-runs/${ids.run2}/pay`, { paidOn: today, method: 'CASH' })).status).toBe(409); // not finalized
    expect((await finance.post(`/payroll-runs/${ids.run2}/finalize`)).status).toBe(201);
    expect((await finance.post(`/payroll-runs/${ids.run2}/pay`, { paidOn: addDays(today, 1), method: 'CASH' })).status).toBe(400);
    expect((await finance.post(`/payroll-runs/${ids.run2}/pay`, { paidOn: today, method: 'BANK_TRANSFER' })).status).toBe(400); // reference needed
    const paid = await finance.post(`/payroll-runs/${ids.run2}/pay`, { paidOn: today, method: 'BANK_TRANSFER', reference: 'BATCH-1207' });
    expect(paid.body).toMatchObject({ status: 'PAID', paymentReference: 'BATCH-1207' });
    expect((await finance.post(`/payroll-runs/${ids.run2}/reverse`, { reason: 'Too late now' })).status).toBe(409);
    await expect(t.prisma.$executeRaw`UPDATE payroll_runs SET note = 'x' WHERE id = ${ids.run2}::uuid`).rejects.toThrow(/cannot be changed/);

    const tb2 = (await finance.get(`/finance/trial-balance?asOf=${today}`)).body;
    expect(tb2.balanced).toBe(true);
    const row = (code: string) => tb2.rows.find((r: { account: { code: string } }) => r.account.code === code);
    expect(row('2100')).toBeUndefined(); // salaries payable settled
    expect(row('1010')).toMatchObject({ credit: paid.body.netTotal }); // paid from the bank
    // A used salary revision is part of the pay history.
    const salary = (await hr.get(`/employees/${ids.e1}/salaries`)).body[0];
    expect((await hr.delete(`/employees/${ids.e1}/salaries/${salary.id}`)).status).toBe(409);
    expect((await hr.delete(`/employees/${ids.e1}`)).status).toBe(409);
  });

  it('records every step in the audit log', async () => {
    const count = async (action: string, entityType: string) => t.prisma.auditLog.count({ where: { organizationId: org.organizationId, action, entityType } });
    expect(await count('GENERATE', 'PayrollRun')).toBe(2);
    expect(await count('FINALIZE', 'PayrollRun')).toBe(2);
    expect(await count('REVERSE', 'PayrollRun')).toBe(1);
    expect(await count('MARK_PAID', 'PayrollRun')).toBe(1);
    expect(await count('APPROVE', 'LeaveRequest')).toBe(2);
    expect(await count('REJECT', 'LeaveRequest')).toBe(1);
    expect(await count('CANCEL', 'LeaveRequest')).toBe(1);
    expect(await count('STATUS_CHANGED', 'Employee')).toBe(2);
  });
});
