import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { NotificationEvents } from '../src/modules/notifications/notification-events.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

/**
 * The remaining module approvals routed through the workflow engine: fee refunds, attendance corrections and mark sheets.
 * Without an attached workflow every module decides as before; with one, the record and its approval request move
 * together. Payroll finalization is deliberately not a workflow module (see the last describe block).
 */
let t: TestApp;
let org: OrgFixture;
let events: NotificationEvents;
let admin: Client; // organization admin: builds workflows
let accountant: Client; // campus A: requests refunds
let accountantP: Client; // campus A: accountant who is also a principal
let manager: Client; // finance manager, campus A: the refund module's own approver
let principal: Client; // campus A: workflow approver
let principal2: Client; // campus A: workflow approver
let campusAdmin: Client; // campus A: requests corrections, enters and submits marks
let adminP: Client; // campus A: campus administrator who is also a principal
let controller: Client; // examination controller, campus A

const today = todayIso();
const thisMonth = today.slice(0, 7);
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'scale' | 'g5' | 'secA' | 'secB' | 'voucher' | 'exam' | 'markedBy' | 'enrollment' | 'student', string>;
const papers: Record<string, string> = {};
const students: Record<'A' | 'B', string[]> = { A: [], B: [] };

beforeAll(async () => {
  t = await createTestApp();
  events = t.app.get(NotificationEvents);
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  const as = async (assignments: { role: string; campusId: string | null }[]) => loginAs(t.app, (await createUser(p, org, assignments)).email);
  admin = await as([{ role: 'organization_admin', campusId: null }]);
  accountant = await as([{ role: 'accountant', campusId: A }]);
  accountantP = await as([{ role: 'accountant', campusId: A }, { role: 'principal', campusId: A }]);
  manager = await as([{ role: 'finance_manager', campusId: A }]);
  principal = await as([{ role: 'principal', campusId: A }]);
  principal2 = await as([{ role: 'principal', campusId: A }]);
  const adminUser = await createUser(p, org, [{ role: 'campus_administrator', campusId: A }]);
  ids.markedBy = adminUser.id;
  campusAdmin = await loginAs(t.app, adminUser.email);
  adminP = await as([{ role: 'campus_administrator', campusId: A }, { role: 'principal', campusId: A }]);
  controller = await as([{ role: 'examination_controller', campusId: A }]);

  // School structure: one class, two sections, four subjects, two students per section.
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.scale = (
    await p.gradingScale.create({
      data: { organizationId: o, name: 'Standard', passingPercent: 40, isDefault: true, bands: { create: [{ grade: 'A', minPercent: 0, maxPercent: 100, gradePoint: 4, remark: 'Fine' }] } },
    })
  ).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', capacity: 30 } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', capacity: 30 } })).id;
  for (const [name, code] of [['Mathematics', 'MATH'], ['English', 'ENG'], ['Science', 'SCI'], ['Urdu', 'URD']] as const) {
    const subject = await p.subject.create({ data: { organizationId: o, name, code } });
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId: subject.id, periodsPerWeek: 5 } });
  }
  let n = 0;
  for (const section of ['A', 'B'] as const) {
    for (const firstName of ['Amna', 'Bushra']) {
      n++;
      const s = await p.student.create({
        data: { organizationId: o, campusId: A, admissionNumber: `WR-${n}`, firstName: `${firstName}${section}`, lastName: 'Test', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(-150) },
      });
      const e = await p.enrollment.create({
        data: { organizationId: o, campusId: A, studentId: s.id, academicYearId: ids.year, classId: ids.g5, sectionId: section === 'A' ? ids.secA : ids.secB, rollNumber: n, startDate: d(-150) },
      });
      students[section].push(s.id);
      if (n === 1) {
        ids.student = s.id;
        ids.enrollment = e.id;
      }
    }
  }

  // Fees: one paid voucher that refunds can draw on.
  const head = await manager.post('/fee-heads', { name: 'Tuition fee', code: 'TUI', sortOrder: 1 });
  await manager.post('/fee-structures', { campusId: A, academicYearId: ids.year, classId: ids.g5, name: 'Grade 5 fees', dueDay: 10, lateFee: 0, items: [{ feeHeadId: head.body.id, amount: 50_000, frequency: 'MONTHLY' }] });
  expect((await accountant.post('/fee-vouchers/generate', { campusId: A, period: thisMonth, issueDate: addDays(today, -10), dueDate: addDays(today, -1) })).body.created).toBe(4);
  ids.voucher = (await p.feeVoucher.findFirstOrThrow({ where: { studentId: ids.student, period: thisMonth } })).id;
  expect((await accountant.post(`/fee-vouchers/${ids.voucher}/payments`, { amount: 50_000, method: 'CASH', paidOn: today })).status).toBe(201);

  // Exams: a scheduled exam with one paper per subject.
  const exam = await controller.post('/exams', { campusId: A, academicYearId: ids.year, gradingScaleId: ids.scale, name: 'Mid-term', type: 'MIDTERM', startDate: addDays(today, -10), endDate: addDays(today, -5) });
  ids.exam = exam.body.id;
  expect((await controller.post(`/exams/${ids.exam}/papers/from-curriculum`, { classIds: [ids.g5], maxMarks: 100, passMarks: 33 })).body.created).toBe(4);
  for (const paper of (await controller.get(`/exams/${ids.exam}`)).body.papers as { id: string; subject: { code: string } }[]) papers[paper.subject.code] = paper.id;
  expect((await controller.post(`/exams/${ids.exam}/status`, { status: 'SCHEDULED' })).body).toEqual({ id: ids.exam, status: 'SCHEDULED' });
});
afterAll(() => t.close());

const requestsFor = (recordId: string) => t.prisma.approvalRequest.findMany({ where: { recordId }, orderBy: { submittedAt: 'asc' } });
const approve = (c: Client, requestId: string, note?: string) => c.post(`/approvals/${requestId}/approve`, note ? { note } : {});
const reject = (c: Client, requestId: string, note: string) => c.post(`/approvals/${requestId}/reject`, { note });
const flow = (name: string, appliesTo: string, steps: { name: string; roleId: string; minAmount?: number }[], usesAmount = false) => admin.post('/workflows', { name, appliesTo, usesAmount, steps });
const principalStep = () => [{ name: 'Principal review', roleId: org.roles.principal }];

// Refunds
const refund = (c: Client, amount: number) => c.post(`/fee-vouchers/${ids.voucher}/refunds`, { amount, reason: 'Sibling withdrew' });
const refundRow = async (c: Client, id: string) => (await c.get('/fee-refunds')).body.items.find((x: { id: string }) => x.id === id);
const refundJournal = (id: string) => t.prisma.journalEntry.findFirst({ where: { sourceId: id, source: 'FEE_REFUND' }, include: { lines: true } });

// Attendance corrections: each needs its own past attendance mark.
let day = 20;
const attendanceMark = async () =>
  (
    await t.prisma.studentAttendance.create({
      data: { organizationId: org.organizationId, campusId: org.campuses.a, sectionId: ids.secA, studentId: ids.student, enrollmentId: ids.enrollment, date: d(-day++), status: 'ABSENT', markedById: ids.markedBy },
    })
  ).id;
const correction = async (c: Client) => c.post('/attendance/corrections', { attendanceId: await attendanceMark(), requestedStatus: 'PRESENT', reason: 'Guardian sent a note' });
const correctionRow = async (id: string) => (await principal.get('/attendance/corrections')).body.items.find((x: { id: string }) => x.id === id);
const attendanceOf = async (correctionId: string) => (await t.prisma.attendanceCorrection.findUniqueOrThrow({ where: { id: correctionId }, include: { attendance: true } })).attendance.status;

// Mark sheets
const sheetUrl = (subject: string, section: 'A' | 'B') => `/marks/sheets/${papers[subject]}/${section === 'A' ? ids.secA : ids.secB}`;
const fillAndSubmit = async (c: Client, subject: string, section: 'A' | 'B') => {
  expect((await c.put(sheetUrl(subject, section), { records: students[section].map((studentId, i) => ({ studentId, marksObtained: 60 + i, isAbsent: false })) })).status).toBe(200);
  expect((await c.post(`${sheetUrl(subject, section)}/submit`)).body).toEqual({ status: 'SUBMITTED' });
  return (await t.prisma.markSheet.findFirstOrThrow({ where: { paperId: papers[subject], sectionId: section === 'A' ? ids.secA : ids.secB } })).id;
};
const sheetItem = async (subject: string, section: 'A' | 'B') =>
  ((await principal.get(`/marks/sheets?examId=${ids.exam}`)).body.items as { paperId: string; sectionName: string }[]).find((i) => i.paperId === papers[subject] && i.sectionName === section);

describe('without an attached workflow', () => {
  it('refunds, corrections and mark sheets are decided exactly as before', async () => {
    const r = await refund(accountant, 100);
    expect(r.body).toMatchObject({ status: 'PENDING', workflow: null });
    expect(await refundRow(manager, r.body.id)).toMatchObject({ canApprove: true, workflow: null });
    expect((await manager.post(`/fee-refunds/${r.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    expect(await refundJournal(r.body.id)).not.toBeNull();

    const c = await correction(campusAdmin);
    expect(c.status).toBe(201);
    expect(await correctionRow(c.body.id)).toMatchObject({ status: 'PENDING', workflow: null });
    expect((await principal.post(`/attendance/corrections/${c.body.id}/decision`, { approve: true })).body.status).toBe('APPROVED');
    expect(await attendanceOf(c.body.id)).toBe('PRESENT');

    await fillAndSubmit(campusAdmin, 'MATH', 'A');
    expect(await sheetItem('MATH', 'A')).toMatchObject({ status: 'SUBMITTED', canReview: true, workflow: null });
    expect((await principal.post(`${sheetUrl('MATH', 'A')}/review`, { decision: 'APPROVE' })).body).toEqual({ status: 'APPROVED' });

    expect(await t.prisma.approvalRequest.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });
});

describe('attaching workflows to the remaining modules', () => {
  it('uses amounts only for refunds, and payroll is not an approval point', async () => {
    expect((await flow('Correction approval', 'ATTENDANCE_CORRECTION', principalStep(), true)).status).toBe(400);
    expect((await flow('Mark sheet approval', 'MARK_SHEET', principalStep(), true)).status).toBe(400);
    expect((await flow('Payroll approval', 'PAYROLL_RUN', principalStep())).status).toBe(400);
    const created = await flow('Refund approval', 'FEE_REFUND', [...principalStep(), { name: 'Finance sign-off', roleId: org.roles.finance_manager, minAmount: 5_000 }], true);
    expect(created.status).toBe(201);
    expect((await admin.get('/workflows')).body.items.find((w: { id: string }) => w.id === created.body.id)).toMatchObject({ appliesTo: 'FEE_REFUND', appliesToLabel: 'Fee refunds' });
    expect((await flow('Second refund approval', 'FEE_REFUND', principalStep())).status).toBe(409);
    expect((await flow('Correction approval', 'ATTENDANCE_CORRECTION', principalStep())).status).toBe(201);
    expect((await flow('Mark sheet approval', 'MARK_SHEET', principalStep())).status).toBe(201);
  });
});

describe('fee refunds through the workflow', () => {
  it('requesting opens a linked request with the amount and tells the approvers; the module’s own decision is refused', async () => {
    const r = await refund(accountant, 200);
    expect(r.status).toBe(201);
    expect(r.body.workflow).toMatchObject({ workflow: 'Refund approval', status: 'PENDING', waitingFor: { step: 'Principal review', role: 'Principal' } });
    const [req] = await requestsFor(r.body.id);
    expect(req).toMatchObject({ moduleKey: 'FEE_REFUND', status: 'PENDING' });
    expect(Number(req!.amount)).toBe(200);
    expect((req!.steps as unknown[]).length).toBe(1); // finance only from 5,000
    await events.settle();
    const inbox = (await principal.get('/notifications')).body.items as { event: string; link: string }[];
    expect(inbox.some((x) => x.event === 'APPROVAL_REQUESTED' && x.link === `/approvals/${req!.id}`)).toBe(true);
    expect((await principal.get(`/approvals/${req!.id}`)).body).toMatchObject({ canApprove: true, canCancel: false, source: { module: 'FEE_REFUND', label: 'Fee refunds' } });
    expect((await accountant.get(`/approvals/${req!.id}`)).body.canCancel).toBe(true);

    expect(await refundRow(manager, r.body.id)).toMatchObject({ canApprove: false, canReject: false, canWithdraw: false });
    const direct = await manager.post(`/fee-refunds/${r.body.id}/decision`, { decision: 'APPROVED' });
    expect(direct.status).toBe(409);
    expect(direct.body.message).toContain('approved through the workflow “Refund approval”');
    const voucher = await manager.get(`/fee-vouchers/${ids.voucher}`);
    expect(voucher.body.refunds.find((x: { id: string }) => x.id === r.body.id).workflow).toMatchObject({ status: 'PENDING', number: req!.number });

    // The last step approves it with the module's side effects, once.
    const race = await Promise.all([approve(principal, req!.id, 'Verified'), approve(principal2, req!.id)]);
    expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await refundRow(manager, r.body.id)).toMatchObject({ status: 'APPROVED', approvedOn: today, decidedBy: expect.anything(), workflow: { status: 'APPROVED', waitingFor: null } });
    const journal = await refundJournal(r.body.id);
    expect(journal?.lines.reduce((s, l) => s + Number(l.debit), 0)).toBeCloseTo(200, 2);
    expect(await t.prisma.journalEntry.count({ where: { sourceId: r.body.id, source: 'FEE_REFUND' } })).toBe(1);
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: r.body.id, action: 'APPROVE', module: 'fee_refunds' } });
    expect(audit?.summary).toContain(`through ${req!.number}`);
    expect((await accountant.post(`/fee-refunds/${r.body.id}/pay`, { method: 'CASH', paidOn: today })).body.status).toBe('PAID');
  });

  it('big refunds also need finance, and post nothing until the last step', async () => {
    const r = await refund(accountant, 6_000);
    const [req] = await requestsFor(r.body.id);
    expect((req!.steps as unknown[]).length).toBe(2);
    expect((await approve(manager, req!.id)).status).toBe(403); // not their step yet
    expect((await approve(principal, req!.id)).body).toMatchObject({ status: 'PENDING', step: 2 });
    expect(await refundJournal(r.body.id)).toBeNull();
    expect((await refundRow(manager, r.body.id)).workflow).toMatchObject({ waitingFor: { step: 'Finance sign-off', role: 'Finance Manager' } });
    expect((await approve(manager, req!.id)).body.status).toBe('APPROVED');
    expect(await refundJournal(r.body.id)).not.toBeNull();
  });

  it('the requester never approves, even holding the step’s role', async () => {
    const r = await refund(accountantP, 150);
    const [req] = await requestsFor(r.body.id);
    expect((await accountantP.get('/approvals?box=inbox')).body.items.map((x: { id: string }) => x.id)).not.toContain(req!.id);
    expect((await approve(accountantP, req!.id)).status).toBe(403);
    expect((await approve(principal, req!.id)).body.status).toBe('APPROVED');
  });

  it('rejection carries the reason and posts nothing', async () => {
    const r = await refund(accountant, 120);
    const [req] = await requestsFor(r.body.id);
    expect((await reject(principal, req!.id, 'Fees are not refundable this term')).body.status).toBe('REJECTED');
    expect(await refundRow(manager, r.body.id)).toMatchObject({ status: 'REJECTED', decisionNote: 'Fees are not refundable this term', workflow: { status: 'REJECTED' } });
    expect(await refundJournal(r.body.id)).toBeNull();
  });

  it('withdrawing on either side cancels both', async () => {
    const a = await refund(accountant, 130);
    expect((await accountant.post(`/fee-refunds/${a.body.id}/withdraw`)).body.status).toBe('CANCELLED');
    const [ra] = await requestsFor(a.body.id);
    expect(ra!.status).toBe('CANCELLED');
    expect((await approve(principal, ra!.id)).status).toBe(409);

    const b = await refund(accountant, 140);
    const [rb] = await requestsFor(b.body.id);
    expect((await principal.post(`/approvals/${rb!.id}/cancel`, {})).status).toBe(403); // only the requester
    expect((await accountant.post(`/approvals/${rb!.id}/cancel`, { note: 'Family stayed' })).body.status).toBe('CANCELLED');
    expect(await refundRow(accountant, b.body.id)).toMatchObject({ status: 'CANCELLED', workflow: { status: 'CANCELLED' } });
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: b.body.id, action: 'CANCEL', module: 'fee_refunds' } });
    expect(audit?.summary).toContain(rb!.number);
  });
});

describe('attendance corrections through the workflow', () => {
  it('the workflow decides the correction and changes the mark only when approved', async () => {
    const c = await correction(campusAdmin);
    expect(c.status).toBe(201);
    expect(c.body.workflow).toMatchObject({ workflow: 'Correction approval', status: 'PENDING' });
    const [req] = await requestsFor(c.body.id);
    expect(req).toMatchObject({ moduleKey: 'ATTENDANCE_CORRECTION', amount: null });
    expect(req!.details).toContain('Absent → Present'); // labels, not enum values
    expect(await correctionRow(c.body.id)).toMatchObject({ workflow: { waitingFor: { step: 'Principal review', role: 'Principal' } } });

    const direct = await principal.post(`/attendance/corrections/${c.body.id}/decision`, { approve: true });
    expect(direct.status).toBe(409);
    expect(direct.body.message).toContain('Correction approval');
    expect(await attendanceOf(c.body.id)).toBe('ABSENT');

    const race = await Promise.all([approve(principal, req!.id, 'Note checked'), approve(principal2, req!.id)]);
    expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await correctionRow(c.body.id)).toMatchObject({ status: 'APPROVED', reviewedBy: expect.anything(), workflow: { status: 'APPROVED' } });
    expect(await attendanceOf(c.body.id)).toBe('PRESENT');
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: c.body.id, action: 'STATUS_CHANGED' } });
    expect(audit?.summary).toContain(`through ${req!.number}`);
  });

  it('the requester can’t approve; rejection carries the reason; requests can’t be cancelled', async () => {
    const own = await correction(adminP);
    const [ro] = await requestsFor(own.body.id);
    expect((await approve(adminP, ro!.id)).status).toBe(403);
    expect((await adminP.get(`/approvals/${ro!.id}`)).body).toMatchObject({ canApprove: false, canCancel: false });
    expect((await adminP.post(`/approvals/${ro!.id}/cancel`, {})).status).toBe(409);
    expect((await reject(principal, ro!.id, 'No note on file')).body.status).toBe('REJECTED');
    expect(await correctionRow(own.body.id)).toMatchObject({ status: 'REJECTED', reviewNote: 'No note on file' });
    expect(await attendanceOf(own.body.id)).toBe('ABSENT');
  });
});

describe('mark sheets through the workflow', () => {
  it('submitting opens a request; the module’s own review is refused; the last step approves once', async () => {
    const sheetId = await fillAndSubmit(campusAdmin, 'ENG', 'A');
    const [req] = await requestsFor(sheetId);
    expect(req).toMatchObject({ moduleKey: 'MARK_SHEET', status: 'PENDING', amount: null });
    expect(req!.title).toBe('Mid-term: English marks for Grade 5 A');
    expect(await sheetItem('ENG', 'A')).toMatchObject({ status: 'SUBMITTED', canReview: false, workflow: { status: 'PENDING' } });
    expect((await principal.get(sheetUrl('ENG', 'A'))).body).toMatchObject({ canReview: false, workflow: { waitingFor: { step: 'Principal review', role: 'Principal' } } });
    const direct = await principal.post(`${sheetUrl('ENG', 'A')}/review`, { decision: 'APPROVE' });
    expect(direct.status).toBe(409);
    expect(direct.body.message).toContain('Mark sheet approval');
    expect((await campusAdmin.put(sheetUrl('ENG', 'A'), { records: [{ studentId: students.A[0], marksObtained: 1, isAbsent: false }] })).status).toBe(409); // still locked

    const race = await Promise.all([approve(principal, req!.id), approve(principal2, req!.id)]);
    expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await sheetItem('ENG', 'A')).toMatchObject({ status: 'APPROVED', workflow: { status: 'APPROVED' } });
    const audit = await t.prisma.auditLog.findFirst({ where: { entityId: sheetId, action: 'APPROVE', module: 'marks' } });
    expect(audit?.summary).toContain(`through ${req!.number}`);
  });

  it('rejection returns the sheet with the reason, and resubmitting opens a new request', async () => {
    const sheetId = await fillAndSubmit(campusAdmin, 'SCI', 'A');
    const [first] = await requestsFor(sheetId);
    expect((await reject(principal, first!.id, 'Recheck question 4')).body.status).toBe('REJECTED');
    const returned = (await campusAdmin.get(sheetUrl('SCI', 'A'))).body;
    expect(returned).toMatchObject({ canEdit: true, sheet: { status: 'DRAFT', reviewNote: 'Recheck question 4' }, workflow: { status: 'REJECTED' } });

    await fillAndSubmit(campusAdmin, 'SCI', 'A');
    const all = await requestsFor(sheetId);
    expect(all.map((r) => r.status)).toEqual(['REJECTED', 'PENDING']);
    expect(await sheetItem('SCI', 'A')).toMatchObject({ status: 'SUBMITTED', workflow: { status: 'PENDING', requestId: all[1]!.id } });
    // The database allows one request in progress per record.
    const pending = all[1]!;
    await expect(
      t.prisma.approvalRequest.create({
        data: {
          organizationId: pending.organizationId,
          campusId: pending.campusId,
          number: 'AR-DUPLICATE',
          definitionId: pending.definitionId,
          versionId: pending.versionId,
          title: 'Duplicate',
          steps: pending.steps as Prisma.InputJsonValue,
          requestedById: pending.requestedById,
          moduleKey: 'MARK_SHEET',
          recordId: sheetId,
        },
      }),
    ).rejects.toThrow(/Unique constraint/);
    expect((await approve(principal, pending.id)).body.status).toBe('APPROVED');
    expect((await campusAdmin.get(sheetUrl('SCI', 'A'))).body.sheet.status).toBe('APPROVED');
  });

  it('the submitter can’t approve their own sheet, and submitted sheets can’t be withdrawn', async () => {
    const sheetId = await fillAndSubmit(adminP, 'URD', 'A');
    const [req] = await requestsFor(sheetId);
    expect((await adminP.get('/approvals?box=inbox')).body.items.map((x: { id: string }) => x.id)).not.toContain(req!.id);
    expect((await approve(adminP, req!.id)).status).toBe(403);
    expect((await adminP.post(`/approvals/${req!.id}/cancel`, {})).status).toBe(409);
    expect((await approve(principal, req!.id)).body.status).toBe('APPROVED');
  });

  it('keeps the module’s rule that sheets are only reviewed while the exam is scheduled', async () => {
    const sheetId = await fillAndSubmit(campusAdmin, 'MATH', 'B');
    const [req] = await requestsFor(sheetId);
    await t.prisma.exam.update({ where: { id: ids.exam }, data: { status: 'DRAFT' } });
    const refused = await approve(principal, req!.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('while the exam is scheduled');
    expect((await principal.get(`/approvals/${req!.id}`)).body).toMatchObject({ status: 'PENDING', canApprove: true });
    await t.prisma.exam.update({ where: { id: ids.exam }, data: { status: 'SCHEDULED' } });
    expect((await approve(principal, req!.id)).body.status).toBe('APPROVED');
  });
});

describe('turning the workflows off', () => {
  it('sends new records back to the module’s own approval', async () => {
    const flows = (await admin.get('/workflows')).body.items as { id: string; appliesTo: string | null }[];
    for (const f of flows.filter((x) => x.appliesTo)) expect((await admin.patch(`/workflows/${f.id}`, { isActive: false })).status).toBe(200);
    const r = await refund(accountant, 110);
    expect(r.body.workflow).toBeNull();
    expect((await manager.post(`/fee-refunds/${r.body.id}/decision`, { decision: 'REJECTED', note: 'Not needed' })).body.status).toBe('REJECTED');
    const c = await correction(campusAdmin);
    expect(c.body.workflow).toBeNull();
    expect((await principal.post(`/attendance/corrections/${c.body.id}/decision`, { approve: false, note: 'No' })).body.status).toBe('REJECTED');
    await fillAndSubmit(campusAdmin, 'ENG', 'B');
    expect((await principal.post(`${sheetUrl('ENG', 'B')}/review`, { decision: 'APPROVE' })).body).toEqual({ status: 'APPROVED' });
  });
});
