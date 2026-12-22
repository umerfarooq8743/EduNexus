import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { accountForMethod, employeeName, fromCents, toCents } from '@school/shared';
import type { LeaveDecisionInput, LoanRepaymentInput, PayrollPayInput, StaffLoanInput, StaffLoanListQuery } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday, yearOf } from '../finance/finance.helpers.js';
import { LedgerService } from '../finance/ledger.service.js';
import { EMPLOYEE_BRIEF, hrCampuses } from './hr.helpers.js';

type Db = Prisma.TransactionClient;

/** Repayments that count: money paid back directly, and deductions of payrolls that were finalized (not reversed). */
const COUNTED: Prisma.StaffLoanRepaymentWhereInput = { OR: [{ payslipId: null }, { payslip: { run: { status: { in: ['FINALIZED', 'PAID'] } } } }] };

async function repaid(db: Db, loanIds: string[]): Promise<Map<string, number>> {
  const sums = await db.staffLoanRepayment.groupBy({ by: ['loanId'], where: { loanId: { in: loanIds }, ...COUNTED }, _sum: { amount: true } });
  return new Map(sums.map((s) => [s.loanId, Number(s._sum.amount ?? 0)]));
}

/** What payroll should deduct in a month: each loan's instalment, or the rest of the loan if that is less. */
export async function loansDue(db: Db, employeeIds: string[], period: string): Promise<Map<string, { loanId: string; name: string; amount: number }[]>> {
  const loans = await db.staffLoan.findMany({ where: { employeeId: { in: employeeIds }, status: 'PAID_OUT', firstPeriod: { lte: period } }, orderBy: { number: 'asc' } });
  const done = await repaid(db, loans.map((l) => l.id));
  const out = new Map<string, { loanId: string; name: string; amount: number }[]>();
  for (const l of loans) {
    const left = toCents(Number(l.amount)) - toCents(done.get(l.id) ?? 0);
    if (left <= 0) continue;
    out.set(l.employeeId, [...(out.get(l.employeeId) ?? []), { loanId: l.id, name: `Loan ${l.number}`, amount: fromCents(Math.min(left, toCents(Number(l.installment)))) }]);
  }
  return out;
}

/** Hold the loans of everyone in a payroll run, so a direct repayment and the deduction can't both use the same balance. */
export async function lockLoansOfRun(tx: Db, runId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "staff_loans" WHERE "status" = 'PAID_OUT' AND "employee_id" IN (SELECT "employee_id" FROM "payslips" WHERE "run_id" = ${runId}::uuid) ORDER BY "id" FOR UPDATE`;
}

const SELECT = {
  id: true,
  campusId: true,
  number: true,
  amount: true,
  installment: true,
  firstPeriod: true,
  reason: true,
  status: true,
  decisionNote: true,
  paidOn: true,
  paymentMethod: true,
  paymentReference: true,
  requestedById: true,
  createdAt: true,
  employee: { select: { ...EMPLOYEE_BRIEF, userId: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.StaffLoanSelect;
type Loan = Prisma.StaffLoanGetPayload<{ select: typeof SELECT }>;

/**
 * Loans and salary advances: requested by HR, approved by someone else, paid out from cash or bank, and repaid
 * through payroll or directly. The books carry the balance as an asset (staff loans and advances).
 */
@Injectable()
export class LoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  private view(access: AccessContext, user: AuthenticatedUser, l: Loan, done: number) {
    const involved = l.requestedById === user.id || l.employee.userId === user.id;
    const approver = access.hasAtCampus('payroll:approve', l.campusId);
    const balance = l.status === 'PAID_OUT' ? fromCents(toCents(Number(l.amount)) - toCents(done)) : 0;
    return {
      ...l,
      repaid: done,
      balance,
      canApprove: l.status === 'PENDING' && !involved && approver,
      canReject: l.status === 'PENDING' && !involved && access.hasAtCampus('payroll:reject', l.campusId),
      canCancel: l.status === 'PENDING' && l.requestedById === user.id,
      canPayOut: l.status === 'APPROVED' && approver && l.employee.userId !== user.id,
      canRepay: balance > 0 && approver,
    };
  }

  async list(scope: DataScope, access: AccessContext, user: AuthenticatedUser, q: StaffLoanListQuery) {
    const where: Prisma.StaffLoanWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { number: { contains: q.search, mode: 'insensitive' } },
              { employee: { firstName: { contains: q.search, mode: 'insensitive' } } },
              { employee: { lastName: { contains: q.search, mode: 'insensitive' } } },
              { employee: { employeeNumber: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.staffLoan.findMany({ where, select: SELECT, orderBy: orderByFor(q, ['number', 'amount', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.staffLoan.count({ where }),
    ]);
    const done = await repaid(this.prisma, items.map((l) => l.id));
    return paginated(present(items.map((l) => this.view(access, user, l, done.get(l.id) ?? 0))), total, q);
  }

  async create(scope: DataScope, user: AuthenticatedUser, input: StaffLoanInput) {
    const e = await this.prisma.employee.findFirst({ where: { id: input.employeeId, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!e) throw new NotFoundException('Employee not found.');
    if (e.status !== 'ACTIVE') throw new BadRequestException('Only active employees can get a loan.');
    const today = await orgToday(this.prisma, scope.organizationId);
    if (input.firstPeriod < today.slice(0, 7)) throw new BadRequestException('Deductions cannot start in a past month.');
    return this.prisma.$transaction(async (tx) => {
      const number = await nextSequenceNumber(tx, scope.organizationId, 'LN', yearOf(today));
      const l = await tx.staffLoan.create({ data: { organizationId: scope.organizationId, campusId: e.campusId, number, requestedById: user.id, ...input }, select: SELECT });
      // Like salaries, amounts stay out of the audit log.
      await this.record(tx, 'CREATE', l, 'Requested');
      return present(l);
    });
  }

  async decide(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: LeaveDecisionInput) {
    const l = await this.find(scope, id);
    if (!access.hasAtCampus(input.decision === 'APPROVED' ? 'payroll:approve' : 'payroll:reject', l.campusId)) throw new ForbiddenException('You do not have permission to make this decision.');
    if (l.requestedById === user.id || l.employee.userId === user.id) throw new ForbiddenException("You can't decide a loan you requested or would receive.");
    if (l.status !== 'PENDING') throw new ConflictException('This loan has already been decided.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffLoan.updateMany({ where: { id, status: 'PENDING' }, data: { status: input.decision, decidedById: user.id, decidedAt: new Date(), decisionNote: input.note } });
      if (!count) throw new ConflictException('This loan has already been decided.');
      await this.record(tx, input.decision === 'APPROVED' ? 'APPROVE' : 'REJECT', l, input.decision === 'APPROVED' ? 'Approved' : 'Rejected');
      return this.reload(tx, id);
    });
  }

  async cancel(scope: DataScope, user: AuthenticatedUser, id: string) {
    const l = await this.find(scope, id);
    if (l.requestedById !== user.id) throw new ForbiddenException('Only the person who requested this loan can withdraw it.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffLoan.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      if (!count) throw new ConflictException('This loan has already been decided.');
      await this.record(tx, 'CANCEL', l, 'Withdrew');
      return this.reload(tx, id);
    });
  }

  /** Dr staff loans, Cr cash or bank. */
  async payOut(scope: DataScope, user: AuthenticatedUser, id: string, input: PayrollPayInput) {
    const l = await this.find(scope, id);
    if (l.employee.userId === user.id) throw new ForbiddenException("You can't pay out your own loan.");
    if (l.status !== 'APPROVED') throw new ConflictException(l.status === 'PAID_OUT' ? 'This loan was already paid out.' : 'Only an approved loan can be paid out.');
    if (input.paidOn > (await orgToday(this.prisma, scope.organizationId))) throw new BadRequestException('The payment date cannot be in the future.');
    if (input.paidOn < fromDateOnly(l.createdAt)) throw new BadRequestException('The payment date cannot be before the loan was requested.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffLoan.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PAID_OUT', paidById: user.id, paidOn: toDateOnly(input.paidOn), paymentMethod: input.method, paymentReference: input.reference } });
      if (!count) throw new ConflictException('This loan was already paid out.');
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      const amount = Number(l.amount);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: l.campusId,
        entryDate: input.paidOn,
        source: 'STAFF_LOAN',
        sourceId: id,
        memo: `Staff loan ${l.number} paid out`,
        userId: user.id,
        lines: [
          { accountId: acc.STAFF_LOANS, debit: amount, credit: 0 },
          { accountId: acc[accountForMethod(input.method)], debit: 0, credit: amount },
        ],
      });
      await this.record(tx, 'MARK_PAID', l, 'Paid out');
      return this.reload(tx, id);
    });
  }

  /** Money paid back outside payroll, for example when an employee leaves. Dr cash or bank, Cr staff loans. */
  async repay(scope: DataScope, user: AuthenticatedUser, id: string, input: LoanRepaymentInput) {
    const l = await this.find(scope, id);
    if (l.status !== 'PAID_OUT') throw new ConflictException('This loan has not been paid out.');
    if (input.paidOn > (await orgToday(this.prisma, scope.organizationId))) throw new BadRequestException('The payment date cannot be in the future.');
    if (input.paidOn < fromDateOnly(l.paidOn!)) throw new BadRequestException('The payment date cannot be before the loan was paid out.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "staff_loans" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const left = fromCents(toCents(Number(l.amount)) - toCents((await repaid(tx, [id])).get(id) ?? 0));
      if (toCents(input.amount) > toCents(left)) throw new BadRequestException(left > 0 ? `Only ${left.toFixed(2)} is left to repay.` : 'This loan is already repaid.');
      await tx.staffLoanRepayment.create({ data: { loanId: id, amount: input.amount, paidOn: toDateOnly(input.paidOn), method: input.method, reference: input.reference, recordedById: user.id } });
      const acc = await this.ledger.systemAccounts(tx, scope.organizationId);
      await this.ledger.post(tx, {
        organizationId: scope.organizationId,
        campusId: l.campusId,
        entryDate: input.paidOn,
        source: 'STAFF_LOAN_REPAYMENT',
        sourceId: id,
        memo: `Repayment of staff loan ${l.number}`,
        userId: user.id,
        lines: [
          { accountId: acc[accountForMethod(input.method)], debit: input.amount, credit: 0 },
          { accountId: acc.STAFF_LOANS, debit: 0, credit: input.amount },
        ],
      });
      await this.record(tx, 'PAYMENT_RECEIVED', l, 'Recorded a repayment of');
      return this.reload(tx, id);
    });
  }

  private record(tx: Db, action: 'CREATE' | 'APPROVE' | 'REJECT' | 'CANCEL' | 'MARK_PAID' | 'PAYMENT_RECEIVED', l: Loan, verb: string) {
    return this.audit.record({ action, module: 'payroll', entityType: 'StaffLoan', entityId: l.id, campusId: l.campusId, summary: `${verb} loan ${l.number} for ${employeeName(l.employee)}` }, tx);
  }

  private async find(scope: DataScope, id: string): Promise<Loan> {
    const l = await this.prisma.staffLoan.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } }, select: SELECT });
    if (!l) throw new NotFoundException('Loan not found.');
    return l;
  }
  private async reload(tx: Db, id: string) {
    const l = await tx.staffLoan.findUniqueOrThrow({ where: { id }, select: SELECT });
    const done = (await repaid(tx, [id])).get(id) ?? 0;
    return present({ ...l, repaid: done, balance: l.status === 'PAID_OUT' ? fromCents(toCents(Number(l.amount)) - toCents(done)) : 0 });
  }
}
