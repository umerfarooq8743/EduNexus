import { workingDates } from '@school/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

/**
 * Module approvals routed through the workflow engine: purchase orders, expenses, fee concessions and leave.
 * Without an attached workflow every module approves as before; with one, the module record and its approval
 * request move together.
 */
let t: TestApp;
let org: OrgFixture;
let admin: Client; // organization admin: builds workflows
let store: Client; // inventory manager, campus A: requests purchases
let store2: Client; // inventory manager, campus A: the module's own approver
let storeP: Client; // inventory manager who is also a principal at campus A
let principal: Client; // campus A
let principal2: Client; // campus A
let principalB: Client; // campus B
let finance: Client; // finance manager, campus A
let finance2: Client; // finance manager, campus A
let accountant: Client; // campus A: requests expenses and concessions
let hr: Client; // HR manager, campus A
let teacher: Client; // campus A, linked to employee "teacherEmp"
let headEmp: Client; // a principal who is also an employee (their own leave must not reach them)
let events: NotificationEvents;

const today = todayIso();
const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
// Single working days ahead, all in one calendar year (leave can't span years).
const future = (() => {
  const days = workingDates({ startDate: addDays(today, 7), endDate: addDays(today, 90) }, MON_FRI, []);
  return days.filter((d) => d.slice(0, 4) === days[0]!.slice(0, 4));
})();
const ids = {} as Record<'supplier' | 'paper' | 'chalk' | 'account' | 'year' | 'student' | 'teacherEmp' | 'headEmp' | 'cl' | 'sl' | 'poFlow' | 'expFlow' | 'conFlow' | 'leaveFlow', string>;

beforeAll(async () => {
  t = await createTestApp();
  events = t.app.get(NotificationEvents);
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const A = org.campuses.a;
  const as = async (assignments: { role: string; campusId: string | null }[]) => loginAs(t.app, (await createUser(p, org, assignments)).email);
  admin = await as([{ role: 'organization_admin', campusId: null }]);
  store = await as([{ role: 'inventory_manager', campusId: A }]);
  store2 = await as([{ role: 'inventory_manager', campusId: A }]);
  storeP = await as([{ role: 'inventory_manager', campusId: A }, { role: 'principal', campusId: A }]);
  principal = await as([{ role: 'principal', campusId: A }]);
  principal2 = await as([{ role: 'principal', campusId: A }]);
  principalB = await as([{ role: 'principal', campusId: org.campuses.b }]);
  finance = await as([{ role: 'finance_manager', campusId: A }]);
  finance2 = await as([{ role: 'finance_manager', campusId: A }]);
  accountant = await as([{ role: 'accountant', campusId: A }]);
  hr = await as([{ role: 'hr_manager', campusId: A }]);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  teacher = await loginAs(t.app, teacherUser.email);
  const headUser = await createUser(p, org, [{ role: 'principal', campusId: A }]);
  headEmp = await loginAs(t.app, headUser.email);

  // Store, finance, fee and HR fixtures.
  ids.supplier = (await store.post('/inventory/suppliers', { name: 'City Stationers' })).body.id;
  ids.paper = (await store.post('/inventory/items', { campusId: A, name: 'A4 paper', code: 'A4', unit: 'ream' })).body.id;
  ids.chalk = (await store.post('/inventory/items', { campusId: A, name: 'Chalk', code: 'CH', unit: 'box' })).body.id;
  ids.account = (await accountant.get('/expenses/options')).body.accounts[0].id;
  const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
  ids.year = (await p.academicYear.create({ data: { organizationId: org.organizationId, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.student = (
    await p.student.create({ data: { organizationId: org.organizationId, campusId: A, admissionNumber: 'WF-1', firstName: 'Hira', lastName: 'Khan', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(-150) } })
  ).id;
  const employee = (over: object) => ({ campusId: A, gender: 'FEMALE', joinDate: addDays(today, -400), ...over });
  ids.teacherEmp = (await hr.post('/employees', employee({ firstName: 'Ayesha', lastName: 'Teacher', userId: teacherUser.id }))).body.id;
  ids.headEmp = (await hr.post('/employees', employee({ firstName: 'Nadia', lastName: 'Head', userId: headUser.id }))).body.id;
  ids.cl = (await hr.post('/leave-types', { name: 'Casual leave', code: 'CL', daysPerYear: 10, isPaid: true })).body.id;
  ids.sl = (await hr.post('/leave-types', { name: 'Study leave', code: 'SL', daysPerYear: 2, isPaid: true })).body.id;
});
afterAll(() => t.close());

const order = (quantity: number, unitPrice: number) => ({ campusId: org.campuses.a, supplierId: ids.supplier, lines: [{ itemId: ids.paper, quantity, unitPrice }] });
const expense = (amount: number) => ({ campusId: org.campuses.a, accountId: ids.account, payee: 'City Electric', description: 'Electricity bill', expenseDate: addDays(today, -2), amount });
const concession = () => ({ studentId: ids.student, academicYearId: ids.year, type: 'PERCENTAGE', value: 25, reason: 'Sibling discount' });
const leave = (day: string, over: object = {}) => ({ leaveTypeId: ids.cl, startDate: day, endDate: day, reason: 'Family matter', ...over });
const requestsFor = (recordId: string) => t.prisma.approvalRequest.findMany({ where: { recordId } });
const journalFor = (sourceId: string) => t.prisma.journalEntry.findFirst({ where: { sourceId, source: 'EXPENSE' }, include: { lines: true } });
const approve = (c: Client, requestId: string, note?: string) => c.post(`/approvals/${requestId}/approve`, note ? { note } : {});
const reject = (c: Client, requestId: string, note: string) => c.post(`/approvals/${requestId}/reject`, { note });

describe('without an attached workflow', () => {
  it('every module approves exactly as before', async () => {
    const po = await store.post('/inventory/orders', order(2, 100));
    expect(po.body).toMatchObject({ status: 'PENDING', workflow: null });
    expect((await store2.get(`/inventory/orders/${po.body.id}`)).body.canDecide).toBe(true);
    expect((await store2.post(`/inventory/orders/${po.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');

    const e = await accountant.post('/expenses', expense(500));
    expect((await finance.get('/expenses')).body.items.find((x: { id: string }) => x.id === e.body.id)).toMatchObject({ workflow: null, canApprove: true });
    expect((await finance.post(`/expenses/${e.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    expect(await journalFor(e.body.id)).not.toBeNull();

    const c = await accountant.post('/fee-concessions', concession());
    expect((await principal.post(`/fee-concessions/${c.body.id}/decision`, { decision: 'REJECTED', note: 'Not eligible' })).body.status).toBe('REJECTED');

    const l = await teacher.post('/leave-requests', leave(future[0]!));
    expect((await hr.post(`/leave-requests/${l.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');

    expect(await t.prisma.approvalRequest.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });
});

describe('attaching workflows to modules', () => {
  it('allows one active workflow per module, with the module’s own amount rules', async () => {
    const steps = [
      { name: 'Principal review', roleId: org.roles.principal },
      { name: 'Finance approval', roleId: org.roles.finance_manager, minAmount: 50_000 },
    ];
    const po = { name: 'Purchase approval', appliesTo: 'PURCHASE_ORDER', usesAmount: true, steps };
    expect((await principal.post('/workflows', po)).status).toBe(403);
    expect((await admin.post('/workflows', { ...po, requesterRoleIds: [org.roles.inventory_manager] })).status).toBe(400);
    expect((await admin.post('/workflows', { ...po, appliesTo: 'SOMETHING' })).status).toBe(400);
    const created = await admin.post('/workflows', po);
    expect(created.status).toBe(201);
    ids.poFlow = created.body.id;
    const second = await admin.post('/workflows', { ...po, name: 'Second purchase approval' });
    expect(second.status).toBe(409);
    expect(second.body.message).toContain('Purchase approval');
    // An inactive one can exist alongside, but can't be switched on while the first is active.
    const spare = await admin.post('/workflows', { name: 'Spare', usesAmount: false, steps: [{ name: 'Any', roleId: org.roles.principal }] });
    expect((await admin.patch(`/workflows/${spare.body.id}`, { appliesTo: 'PURCHASE_ORDER' })).status).toBe(409);
    expect((await admin.patch(`/workflows/${spare.body.id}`, { appliesTo: 'PURCHASE_ORDER', isActive: false })).status).toBe(200);
    expect((await admin.patch(`/workflows/${spare.body.id}`, { isActive: true })).status).toBe(409);
    // A row inserted behind the service's back is still refused by the partial unique index.
    await expect(t.prisma.workflowDefinition.update({ where: { id: spare.body.id }, data: { isActive: true } })).rejects.toThrow();

    // Concessions and leave carry no amount.
    expect((await admin.post('/workflows', { name: 'Concession approval', appliesTo: 'FEE_CONCESSION', usesAmount: true, steps: [{ name: 'Principal review', roleId: org.roles.principal }] })).status).toBe(400);

    const list = await admin.get('/workflows');
    expect(list.body.items.find((w: { id: string }) => w.id === ids.poFlow)).toMatchObject({ appliesTo: 'PURCHASE_ORDER', appliesToLabel: 'Purchase orders' });
    // Module workflows are not hand-submitted request types.
    expect((await storeP.get('/approvals/types')).body.map((x: { name: string }) => x.name)).not.toContain('Purchase approval');
    expect((await principal.post('/approvals', { definitionId: ids.poFlow, campusId: org.campuses.a, title: 'By hand', amount: 10 })).status).toBe(400);
  });
});

describe('purchase orders through the workflow', () => {
  let small = { id: '', request: '' };
  let big = { id: '', request: '' };

  it('creating an order opens a linked request and tells the first approvers', async () => {
    const res = await store.post('/inventory/orders', order(10, 100));
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.workflow).toMatchObject({ workflow: 'Purchase approval', status: 'PENDING', waitingFor: { step: 'Principal review', role: 'Principal' } });
    small = { id: res.body.id, request: res.body.workflow.requestId };
    const [r] = await requestsFor(small.id);
    expect(r).toMatchObject({ moduleKey: 'PURCHASE_ORDER', campusId: org.campuses.a, amount: expect.anything(), status: 'PENDING' });
    expect(Number(r!.amount)).toBe(1000);
    expect(r!.title).toContain(res.body.number);
    expect((r!.steps as unknown[]).length).toBe(1); // finance only from 50,000

    await events.settle();
    const inbox = (await principal.get('/notifications')).body.items as { event: string; link: string }[];
    expect(inbox.some((n) => n.event === 'APPROVAL_REQUESTED' && n.link === `/approvals/${small.request}`)).toBe(true);

    const detail = await principal.get(`/approvals/${small.request}`);
    expect(detail.body).toMatchObject({ canApprove: true, canCancel: false, source: { module: 'PURCHASE_ORDER', label: 'Purchase orders' } });
  });

  it('the module’s own decision is refused while the workflow is in progress', async () => {
    const view = await store2.get(`/inventory/orders/${small.id}`);
    expect(view.body.canDecide).toBe(false);
    const direct = await store2.post(`/inventory/orders/${small.id}/decision`, { decision: 'APPROVED' });
    expect(direct.status).toBe(409);
    expect(direct.body.message).toContain('approved through the workflow “Purchase approval”');
    expect(direct.body.message).toContain('Waiting for: Principal review (Principal)');
    expect((await principalB.get(`/approvals/${small.request}`)).status).toBe(404);
    expect((await store.post(`/approvals/${small.request}/approve`, {})).status).toBe(403); // no approvals:approve
  });

  it('the requester can’t approve their own order at any step, even holding the step’s role', async () => {
    const own = await storeP.post('/inventory/orders', order(1, 100));
    const requestId = own.body.workflow.requestId as string;
    expect((await storeP.get('/approvals?box=inbox')).body.items.map((x: { id: string }) => x.id)).not.toContain(requestId);
    expect((await approve(storeP, requestId)).status).toBe(403);
    expect((await principal.post(`/approvals/${requestId}/approve`, {})).body.status).toBe('APPROVED');
    expect((await store.get(`/inventory/orders/${own.body.id}`)).body.status).toBe('APPROVED');
  });

  it('the final approval approves the order with its side effects, once', async () => {
    const race = await Promise.all([approve(principal, small.request, 'Fine'), approve(principal2, small.request)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const o = (await store.get(`/inventory/orders/${small.id}`)).body;
    expect(o).toMatchObject({ status: 'APPROVED', canReceive: true, workflow: { status: 'APPROVED', waitingFor: null } });
    expect(o.decidedBy).not.toBeNull();
    expect((await approve(principal, small.request)).status).toBe(409); // stale
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: small.id, action: 'APPROVE' } });
    expect(audit?.summary).toContain('through AR-');
    // Goods can now be received into stock, as after a direct approval.
    const lineId = o.lines[0].id as string;
    expect((await store.post(`/inventory/orders/${small.id}/receive`, { lines: [{ lineId, quantity: 10 }] })).body.status).toBe('RECEIVED');
  });

  it('amount thresholds route big orders through finance as well', async () => {
    const res = await store.post('/inventory/orders', order(100, 600));
    big = { id: res.body.id, request: res.body.workflow.requestId };
    expect((await principal.get(`/approvals/${big.request}`)).body.stepCount).toBe(2);
    expect((await approve(finance, big.request)).status).toBe(403); // not their step yet
    expect((await approve(principal, big.request)).body).toMatchObject({ status: 'PENDING', step: 2 });
    expect((await store.get(`/inventory/orders/${big.id}`)).body).toMatchObject({ status: 'PENDING', workflow: { waitingFor: { step: 'Finance approval', role: 'Finance Manager' } } });
    expect((await approve(finance, big.request)).body.status).toBe('APPROVED');
    expect((await store.get(`/inventory/orders/${big.id}`)).body.status).toBe('APPROVED');
  });

  it('rejection rejects the order with the reason', async () => {
    const res = await store.post('/inventory/orders', order(3, 100));
    const requestId = res.body.workflow.requestId as string;
    expect((await principal.post(`/approvals/${requestId}/reject`, {})).status).toBe(400);
    expect((await reject(principal, requestId, 'Buy from the central store')).body.status).toBe('REJECTED');
    expect((await store.get(`/inventory/orders/${res.body.id}`)).body).toMatchObject({ status: 'REJECTED', decisionNote: 'Buy from the central store' });
  });

  it('cancelling on either side cancels both', async () => {
    const a = await store.post('/inventory/orders', order(4, 100));
    expect((await store.post(`/inventory/orders/${a.body.id}/cancel`)).body.status).toBe('CANCELLED');
    const [ra] = await requestsFor(a.body.id);
    expect(ra!.status).toBe('CANCELLED');
    expect((await approve(principal, ra!.id)).status).toBe(409);

    const b = await store.post('/inventory/orders', order(5, 100));
    const requestId = b.body.workflow.requestId as string;
    expect((await principal.post(`/approvals/${requestId}/cancel`, {})).status).toBe(403); // only the requester
    expect((await store.post(`/approvals/${requestId}/cancel`, { note: 'Bought elsewhere' })).body.status).toBe('CANCELLED');
    expect((await store.get(`/inventory/orders/${b.body.id}`)).body).toMatchObject({ status: 'CANCELLED', workflow: { status: 'CANCELLED' } });
  });

  it('the database keeps the request tied to its record', async () => {
    await expect(t.prisma.approvalRequest.update({ where: { id: big.request }, data: { recordId: small.id } })).rejects.toThrow(/decided approval request/);
    const pending = await store.post('/inventory/orders', order(6, 100));
    const requestId = pending.body.workflow.requestId as string;
    await expect(t.prisma.approvalRequest.update({ where: { id: requestId }, data: { recordId: small.id } })).rejects.toThrow(/fixed once submitted/);
    await expect(t.prisma.approvalRequest.update({ where: { id: requestId }, data: { moduleKey: null } })).rejects.toThrow();
    expect((await store.post(`/inventory/orders/${pending.body.id}/cancel`)).body.status).toBe('CANCELLED');
  });
});

describe('expenses through the workflow', () => {
  it('posts the cost only when the last step approves, through the right steps for the amount', async () => {
    const res = await admin.post('/workflows', {
      name: 'Expense approval',
      appliesTo: 'EXPENSE',
      usesAmount: true,
      steps: [
        { name: 'Finance check', roleId: org.roles.finance_manager },
        { name: 'Principal sign-off', roleId: org.roles.principal, minAmount: 10_000 },
      ],
    });
    ids.expFlow = res.body.id;

    const small = await accountant.post('/expenses', expense(1200.5));
    expect(small.body.status).toBe('PENDING');
    const [rs] = await requestsFor(small.body.id);
    expect((rs!.steps as unknown[]).length).toBe(1);
    const row = (await finance.get('/expenses')).body.items.find((x: { id: string }) => x.id === small.body.id);
    expect(row).toMatchObject({ canApprove: false, canReject: false, canWithdraw: false, workflow: { waitingFor: { step: 'Finance check', role: 'Finance Manager' } } });
    expect((await finance.post(`/expenses/${small.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    expect((await approve(finance, rs!.id)).body.status).toBe('APPROVED');
    const approved = (await finance.get('/expenses')).body.items.find((x: { id: string }) => x.id === small.body.id);
    expect(approved).toMatchObject({ status: 'APPROVED', canPay: true });
    const journal = await journalFor(small.body.id);
    expect(journal?.lines.reduce((s, l) => s + Number(l.debit), 0)).toBeCloseTo(1200.5, 2);

    const big = await accountant.post('/expenses', expense(20_000));
    const [rb] = await requestsFor(big.body.id);
    expect((await approve(finance, rb!.id)).body).toMatchObject({ status: 'PENDING', step: 2 });
    expect(await journalFor(big.body.id)).toBeNull();
    expect((await approve(principal, rb!.id)).body.status).toBe('APPROVED');
    expect(await journalFor(big.body.id)).not.toBeNull();
  });

  it('the requester never approves, and rejection or withdrawal on either side keeps both in step', async () => {
    const own = await finance.post('/expenses', expense(300));
    const [ro] = await requestsFor(own.body.id);
    expect((await approve(finance, ro!.id)).status).toBe(403);
    expect((await reject(finance2, ro!.id, 'Duplicate bill')).body.status).toBe('REJECTED');
    const rejected = (await finance.get('/expenses')).body.items.find((x: { id: string }) => x.id === own.body.id);
    expect(rejected).toMatchObject({ status: 'REJECTED', decisionNote: 'Duplicate bill' });
    expect(await journalFor(own.body.id)).toBeNull();

    const w = await accountant.post('/expenses', expense(400));
    expect((await accountant.post(`/expenses/${w.body.id}/withdraw`)).body.status).toBe('CANCELLED');
    expect((await requestsFor(w.body.id))[0]!.status).toBe('CANCELLED');

    const c = await accountant.post('/expenses', expense(450));
    const [rc] = await requestsFor(c.body.id);
    expect((await accountant.post(`/approvals/${rc!.id}/cancel`, {})).body.status).toBe('CANCELLED');
    expect((await finance.get('/expenses')).body.items.find((x: { id: string }) => x.id === c.body.id).status).toBe('CANCELLED');
  });
});

describe('fee concessions through the workflow', () => {
  it('are approved or rejected by the workflow; they can’t be withdrawn', async () => {
    const created = await admin.post('/workflows', { name: 'Concession approval', appliesTo: 'FEE_CONCESSION', usesAmount: false, steps: [{ name: 'Principal review', roleId: org.roles.principal }] });
    expect(created.status).toBe(201);
    ids.conFlow = created.body.id;

    const c = await accountant.post('/fee-concessions', concession());
    const [r] = await requestsFor(c.body.id);
    expect(r).toMatchObject({ moduleKey: 'FEE_CONCESSION', amount: null });
    const row = (await principal.get('/fee-concessions')).body.items.find((x: { id: string }) => x.id === c.body.id);
    expect(row).toMatchObject({ canApprove: false, canReject: false, workflow: { status: 'PENDING' } });
    expect((await principal.post(`/fee-concessions/${c.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    expect((await accountant.get(`/approvals/${r!.id}`)).body.canCancel).toBe(false);
    expect((await accountant.post(`/approvals/${r!.id}/cancel`, {})).status).toBe(409);
    expect((await approve(principal, r!.id)).body.status).toBe('APPROVED');
    const approved = (await principal.get('/fee-concessions')).body.items.find((x: { id: string }) => x.id === c.body.id);
    expect(approved).toMatchObject({ status: 'APPROVED', canRevoke: true });
    // Revoking stays a module action.
    expect((await finance.post(`/fee-concessions/${c.body.id}/decision`, { decision: 'REVOKED', note: 'Sibling left the school' })).body.status).toBe('REVOKED');

    const c2 = await accountant.post('/fee-concessions', concession());
    const [r2] = await requestsFor(c2.body.id);
    expect((await reject(principal, r2!.id, 'Documents missing')).body.status).toBe('REJECTED');
    expect((await principal.get('/fee-concessions')).body.items.find((x: { id: string }) => x.id === c2.body.id)).toMatchObject({ status: 'REJECTED', decisionNote: 'Documents missing' });
  });
});

describe('leave through the workflow', () => {
  it('goes through each step and tells the employee when the last one approves', async () => {
    const created = await admin.post('/workflows', {
      name: 'Leave approval',
      appliesTo: 'LEAVE_REQUEST',
      usesAmount: false,
      steps: [
        { name: 'Head of campus', roleId: org.roles.principal },
        { name: 'HR', roleId: org.roles.hr_manager },
      ],
    });
    ids.leaveFlow = created.body.id;

    const l = await teacher.post('/leave-requests', leave(future[1]!));
    expect(l.status).toBe(201);
    const [r] = await requestsFor(l.body.id);
    expect((await hr.post(`/leave-requests/${l.body.id}/decision`, { decision: 'APPROVED' })).status).toBe(409);
    expect((await hr.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === l.body.id)).toMatchObject({ canApprove: false, canCancel: true, workflow: { waitingFor: { step: 'Head of campus', role: 'Principal' } } });
    expect((await approve(principal, r!.id)).body).toMatchObject({ status: 'PENDING', step: 2 });
    expect((await hr.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === l.body.id).status).toBe('PENDING');
    expect((await approve(hr, r!.id, 'Enjoy')).body.status).toBe('APPROVED');
    expect((await teacher.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === l.body.id)).toMatchObject({ status: 'APPROVED', decisionNote: 'Enjoy' });
    await events.settle();
    const inbox = (await teacher.get('/notifications')).body.items as { event: string }[];
    expect(inbox.filter((n) => n.event === 'LEAVE_DECIDED')).toHaveLength(2); // the direct approval earlier, and this one
  });

  it('the employee the leave is for can’t decide it, even when HR requested it', async () => {
    const l = await hr.post('/leave-requests', leave(future[2]!, { employeeId: ids.headEmp }));
    const [r] = await requestsFor(l.body.id);
    expect((await headEmp.get('/approvals?box=inbox')).body.items.map((x: { id: string }) => x.id)).not.toContain(r!.id);
    expect((await headEmp.get(`/approvals/${r!.id}`)).body.canApprove).toBe(false);
    expect((await approve(headEmp, r!.id)).status).toBe(403);
    expect((await approve(principal, r!.id)).body.status).toBe('PENDING');
    expect((await approve(hr, r!.id)).status).toBe(403); // HR requested it
    expect((await reject(principal, r!.id, 'Exams that week')).status).toBe(403); // not their step any more
  });

  it('re-checks the balance at the last step and leaves the request pending if it no longer fits', async () => {
    const l = await teacher.post('/leave-requests', leave(future[3]!, { leaveTypeId: ids.sl, endDate: future[4]! }));
    expect(l.status).toBe(201);
    const [r] = await requestsFor(l.body.id);
    expect((await approve(principal, r!.id)).body.status).toBe('PENDING');
    expect((await hr.patch(`/leave-types/${ids.sl}`, { daysPerYear: 1 })).status).toBe(200);
    const refused = await approve(hr, r!.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Approving would exceed');
    expect((await hr.get(`/approvals/${r!.id}`)).body).toMatchObject({ status: 'PENDING', step: 2, canApprove: true });
    expect((await teacher.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === l.body.id).status).toBe('PENDING');
    expect((await hr.patch(`/leave-types/${ids.sl}`, { daysPerYear: 2 })).status).toBe(200);
    expect((await approve(hr, r!.id)).body.status).toBe('APPROVED');
  });

  it('rejection and cancellation on either side keep leave and request in step', async () => {
    const a = await teacher.post('/leave-requests', leave(future[5]!));
    const [ra] = await requestsFor(a.body.id);
    expect((await reject(principal, ra!.id, 'Inspection visit')).body.status).toBe('REJECTED');
    expect((await teacher.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === a.body.id)).toMatchObject({ status: 'REJECTED', decisionNote: 'Inspection visit' });

    const b = await teacher.post('/leave-requests', leave(future[6]!));
    expect((await teacher.post(`/leave-requests/${b.body.id}/cancel`, { reason: 'Plans changed' })).body.status).toBe('CANCELLED');
    const [rb] = await requestsFor(b.body.id);
    expect(rb!.status).toBe('CANCELLED');

    const c = await teacher.post('/leave-requests', leave(future[7]!));
    const [rc] = await requestsFor(c.body.id);
    expect((await teacher.post(`/approvals/${rc!.id}/cancel`, { note: 'Not needed' })).body.status).toBe('CANCELLED');
    expect((await teacher.get('/leave-requests')).body.items.find((x: { id: string }) => x.id === c.body.id)).toMatchObject({ status: 'CANCELLED', cancelReason: 'Not needed' });
  });
});

describe('turning a module workflow off', () => {
  it('sends new records back to the module’s own approval and lets pending requests finish', async () => {
    const pending = await store.post('/inventory/orders', order(7, 100));
    expect((await admin.patch(`/workflows/${ids.poFlow}`, { isActive: false })).status).toBe(200);
    const fresh = await store.post('/inventory/orders', order(8, 100));
    expect(fresh.body.workflow).toBeNull();
    expect((await store2.post(`/inventory/orders/${fresh.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    expect((await approve(principal, pending.body.workflow.requestId)).body.status).toBe('APPROVED');
    expect((await store.get(`/inventory/orders/${pending.body.id}`)).body.status).toBe('APPROVED');

    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: 'approvals' }, select: { action: true } });
    for (const a of ['SUBMIT', 'APPROVE', 'REJECT', 'CANCEL']) expect(audit.some((x) => x.action === a)).toBe(true);
  });
});
