import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { LEAVE_STATUS_LABELS, periodLabel, voucherBalance } from '@school/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { fromDateOnly } from '../../common/dates.js';
import { NotificationsService, type Contact } from './notifications.service.js';

const prettyDate = (d: Date | string) =>
  new Date(`${typeof d === 'string' ? d : fromDateOnly(d)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

/**
 * Turns business events into notifications: works out who should hear about it and fills the template
 * variables. Runs after the business transaction has committed and never fails the action that raised it.
 * `fire` keeps track of work in flight so tests (and shutdown) can wait for it with `settle`.
 */
@Injectable()
export class NotificationEvents implements OnModuleDestroy {
  private readonly logger = new Logger('NotificationEvents');
  private readonly pending = new Set<Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Run in the background; errors are logged, never thrown back to the caller. */
  fire(name: string, work: () => Promise<unknown>): void {
    const p = work()
      .catch((e: unknown) => this.logger.error(`${name} notifications failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Let in-flight jobs finish before the database connection closes. */
  onModuleDestroy() {
    return this.settle();
  }

  /** Wait for every notification job started so far. */
  async settle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private async money(organizationId: string, amount: number) {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { currency: true } });
    return `${org?.currency ?? ''} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
  }

  /** Guardians of students newly marked absent. */
  async studentsAbsent(organizationId: string, campusId: string, sectionId: string, date: string, studentIds: readonly string[]) {
    if (!studentIds.length) return;
    const [section, students, contacts] = await Promise.all([
      this.prisma.section.findUnique({ where: { id: sectionId }, select: { name: true, schoolClass: { select: { name: true } } } }),
      this.prisma.student.findMany({ where: { id: { in: [...studentIds] } }, select: { id: true, firstName: true, lastName: true } }),
      this.notifications.guardianContacts(studentIds),
    ]);
    const sectionName = section ? `${section.schoolClass.name} ${section.name}` : '';
    for (const s of students) {
      await this.notifications.emit({
        organizationId,
        campusId,
        event: 'STUDENT_ABSENT',
        contacts: contacts.get(s.id) ?? [],
        vars: { studentName: fullName(s), date: prettyDate(date), sectionName },
      });
    }
  }

  /** Guardians of each student who got a new fee voucher. */
  async feeVouchersIssued(voucherIds: readonly string[]) {
    if (!voucherIds.length) return;
    const vouchers = await this.prisma.feeVoucher.findMany({
      where: { id: { in: [...voucherIds] }, status: { not: 'CANCELLED' } },
      select: { organizationId: true, campusId: true, studentId: true, number: true, period: true, dueDate: true, netAmount: true, student: { select: { firstName: true, lastName: true } } },
    });
    if (!vouchers.length) return;
    const contacts = await this.notifications.guardianContacts(vouchers.map((v) => v.studentId));
    for (const v of vouchers) {
      await this.notifications.emit({
        organizationId: v.organizationId,
        campusId: v.campusId,
        event: 'FEE_DUE',
        contacts: contacts.get(v.studentId) ?? [],
        vars: {
          studentName: fullName(v.student),
          voucherNumber: v.number,
          amount: await this.money(v.organizationId, v.netAmount.toNumber()),
          dueDate: prettyDate(v.dueDate),
          period: periodLabel(v.period),
        },
      });
    }
  }

  /** Guardians of students whose vouchers were claimed by a reminder run. */
  async feeReminders(voucherIds: readonly string[]) {
    if (!voucherIds.length) return;
    const vouchers = await this.prisma.feeVoucher.findMany({
      where: { id: { in: [...voucherIds] }, status: { in: ['UNPAID', 'PARTIALLY_PAID'] } },
      select: { organizationId: true, campusId: true, studentId: true, number: true, period: true, dueDate: true, netAmount: true, fineAmount: true, paidAmount: true, student: { select: { firstName: true, lastName: true } } },
      orderBy: { number: 'asc' },
    });
    if (!vouchers.length) return;
    const contacts = await this.notifications.guardianContacts(vouchers.map((v) => v.studentId));
    for (const v of vouchers) {
      const balance = voucherBalance({ netAmount: v.netAmount.toNumber(), fineAmount: v.fineAmount.toNumber(), paidAmount: v.paidAmount.toNumber() });
      await this.notifications.emit({
        organizationId: v.organizationId,
        campusId: v.campusId,
        event: 'FEE_REMINDER',
        contacts: contacts.get(v.studentId) ?? [],
        vars: {
          studentName: fullName(v.student),
          voucherNumber: v.number,
          balance: await this.money(v.organizationId, balance),
          dueDate: prettyDate(v.dueDate),
          period: periodLabel(v.period),
        },
      });
    }
  }

  /** Guardians when a payment is recorded against their child's voucher. */
  async paymentReceived(paymentId: string) {
    const p = await this.prisma.feePayment.findUnique({
      where: { id: paymentId },
      select: { organizationId: true, campusId: true, studentId: true, receiptNumber: true, amount: true, paidOn: true, student: { select: { firstName: true, lastName: true } } },
    });
    if (!p) return;
    const contacts = await this.notifications.guardianContacts([p.studentId]);
    await this.notifications.emit({
      organizationId: p.organizationId,
      campusId: p.campusId,
      event: 'PAYMENT_RECEIVED',
      contacts: contacts.get(p.studentId) ?? [],
      vars: { studentName: fullName(p.student), amount: await this.money(p.organizationId, p.amount.toNumber()), receiptNumber: p.receiptNumber, paidOn: prettyDate(p.paidOn) },
    });
  }

  /** Students (with accounts) and guardians in the classes an exam covers. */
  async examScheduled(examId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { organizationId: true, campusId: true, academicYearId: true, name: true, startDate: true, endDate: true, papers: { select: { classId: true } } },
    });
    if (!exam) return;
    const classIds = [...new Set(exam.papers.map((p) => p.classId))];
    const enrollments = await this.prisma.enrollment.findMany({
      where: { academicYearId: exam.academicYearId, classId: { in: classIds }, status: 'ACTIVE', student: { campusId: exam.campusId, status: 'ACTIVE' } },
      select: { studentId: true, student: { select: { userId: true } } },
    });
    const studentIds = enrollments.map((e) => e.studentId);
    const contacts = await this.notifications.guardianContacts(studentIds);
    await this.notifications.emit({
      organizationId: exam.organizationId,
      campusId: exam.campusId,
      event: 'EXAM_SCHEDULED',
      userIds: enrollments.flatMap((e) => (e.student.userId ? [e.student.userId] : [])),
      contacts: studentIds.flatMap((id) => contacts.get(id) ?? []),
      vars: { examName: exam.name, startDate: prettyDate(exam.startDate), endDate: prettyDate(exam.endDate) },
    });
  }

  /** Each student with a published result (if they have an account) and their guardians. */
  async resultsPublished(publicationId: string) {
    const results = await this.prisma.examResult.findMany({
      where: { publicationId },
      select: { organizationId: true, campusId: true, studentId: true, exam: { select: { name: true } }, student: { select: { firstName: true, lastName: true, userId: true } } },
    });
    await this.announceResults(results.map((r) => ({ ...r, examName: r.exam.name })));
  }

  /** The same message for a published term or annual result. */
  async termResultPublished(publicationId: string) {
    const rows = await this.prisma.termResultRow.findMany({
      where: { publicationId },
      select: { organizationId: true, campusId: true, studentId: true, publication: { select: { termResult: { select: { name: true } } } }, student: { select: { firstName: true, lastName: true, userId: true } } },
    });
    await this.announceResults(rows.map((r) => ({ ...r, examName: r.publication.termResult.name })));
  }

  private async announceResults(results: { organizationId: string; campusId: string; studentId: string; examName: string; student: { firstName: string; lastName: string; userId: string | null } }[]) {
    if (!results.length) return;
    const contacts = await this.notifications.guardianContacts(results.map((r) => r.studentId));
    for (const r of results) {
      await this.notifications.emit({
        organizationId: r.organizationId,
        campusId: r.campusId,
        event: 'RESULT_PUBLISHED',
        userIds: r.student.userId ? [r.student.userId] : [],
        contacts: contacts.get(r.studentId) ?? [],
        vars: { studentName: fullName(r.student), examName: r.examName },
      });
    }
  }

  /** The employee whose leave was approved or rejected. */
  async leaveDecided(leaveRequestId: string) {
    const r = await this.prisma.leaveRequest.findUnique({
      where: { id: leaveRequestId },
      select: { organizationId: true, campusId: true, status: true, startDate: true, endDate: true, decisionNote: true, leaveType: { select: { name: true } }, employee: { select: { userId: true, firstName: true, lastName: true } } },
    });
    if (!r?.employee.userId || (r.status !== 'APPROVED' && r.status !== 'REJECTED')) return;
    await this.notifications.emit({
      organizationId: r.organizationId,
      campusId: r.campusId,
      event: 'LEAVE_DECIDED',
      userIds: [r.employee.userId],
      link: '/hr/me',
      vars: {
        employeeName: fullName(r.employee),
        leaveType: r.leaveType.name,
        startDate: prettyDate(r.startDate),
        endDate: prettyDate(r.endDate),
        decision: LEAVE_STATUS_LABELS[r.status].toLowerCase(),
        note: r.decisionNote ? `Note: ${r.decisionNote}` : '',
      },
    });
  }

  /** The guardian named on an approved admission application. */
  async admissionApproved(applicationId: string) {
    const a = await this.prisma.admissionApplication.findUnique({
      where: { id: applicationId },
      select: { organizationId: true, campusId: true, status: true, applicationNumber: true, firstName: true, lastName: true, guardian: true, schoolClass: { select: { name: true } } },
    });
    if (!a || a.status !== 'APPROVED') return;
    const g = (a.guardian ?? {}) as { firstName?: string; lastName?: string; email?: string | null; phone?: string | null };
    const contact: Contact = { name: `${g.firstName ?? ''} ${g.lastName ?? ''}`.trim() || 'Guardian', email: g.email ?? null, phone: g.phone ?? null };
    await this.notifications.emit({
      organizationId: a.organizationId,
      campusId: a.campusId,
      event: 'ADMISSION_APPROVED',
      contacts: [contact],
      vars: { applicantName: fullName(a), applicationNumber: a.applicationNumber, className: a.schoolClass.name },
    });
  }

  /** Every employee with a payslip in a finalized run. */
  async payrollFinalized(runId: string) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      select: { organizationId: true, campusId: true, status: true, period: true, payslips: { select: { employee: { select: { userId: true, firstName: true, lastName: true } } } } },
    });
    if (!run || run.status !== 'FINALIZED') return;
    for (const p of run.payslips) {
      if (!p.employee.userId) continue;
      await this.notifications.emit({
        organizationId: run.organizationId,
        campusId: run.campusId,
        event: 'PAYROLL_FINALIZED',
        userIds: [p.employee.userId],
        link: '/hr/me',
        vars: { employeeName: fullName(p.employee), period: periodLabel(run.period) },
      });
    }
  }

  /** Holders of the role for the request's current step (never the requester). */
  async approvalRequested(requestId: string) {
    const r = await this.prisma.approvalRequest.findUnique({
      where: { id: requestId },
      select: { id: true, organizationId: true, campusId: true, status: true, number: true, title: true, steps: true, currentStep: true, requestedById: true, requestedBy: { select: { firstName: true, lastName: true } } },
    });
    if (!r || r.status !== 'PENDING') return;
    const step = (r.steps as { name: string; roleId: string }[])[r.currentStep];
    if (!step) return;
    const approvers = (await this.notifications.usersWithRole(r.organizationId, step.roleId, r.campusId)).filter((id) => id !== r.requestedById);
    if (!approvers.length) return;
    await this.notifications.emit({
      organizationId: r.organizationId,
      campusId: r.campusId,
      event: 'APPROVAL_REQUESTED',
      userIds: approvers,
      link: `/approvals/${r.id}`,
      vars: { requestNumber: r.number, title: r.title, requesterName: fullName(r.requestedBy), stepName: step.name },
    });
  }
}
