import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { employeeName, periodLabel } from '@school/shared';
import type { CancelLeaveInput, LeaveDecisionInput, LeaveEncashmentInput, LeaveEncashmentListQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { EMPLOYEE_BRIEF, hrCampuses } from './hr.helpers.js';
import { daysTaken, encashedDays, leaveAllowance } from './leave.service.js';

type Db = Prisma.TransactionClient;

const SELECT = {
  id: true,
  campusId: true,
  year: true,
  days: true,
  reason: true,
  status: true,
  fromPeriod: true,
  decidedAt: true,
  decisionNote: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  requestedById: true,
  employee: { select: { ...EMPLOYEE_BRIEF, userId: true } },
  leaveType: { select: { id: true, name: true, code: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, firstName: true, lastName: true } },
  cancelledBy: { select: { id: true, firstName: true, lastName: true } },
  payments: { select: { amount: true, payslip: { select: { id: true, run: { select: { id: true, number: true, period: true, status: true } } } } } },
} as const satisfies Prisma.LeaveEncashmentSelect;
type Row = Prisma.LeaveEncashmentGetPayload<{ select: typeof SELECT }>;

/** Approved encashments of these employees that a payroll for `period` should pay: approved by then and not yet paid. */
export async function encashmentsDue(db: Db, employeeIds: string[], period: string): Promise<Map<string, { id: string; days: number; leaveType: string }[]>> {
  const rows = await db.leaveEncashment.findMany({
    where: { employeeId: { in: employeeIds }, status: 'APPROVED', fromPeriod: { lte: period }, payments: { none: { payslip: { run: { status: { in: ['FINALIZED', 'PAID'] } } } } } },
    select: { id: true, employeeId: true, days: true, leaveType: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const out = new Map<string, { id: string; days: number; leaveType: string }[]>();
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), { id: r.id, days: Number(r.days), leaveType: r.leaveType.name }]);
  return out;
}

/** Hold the approved encashments of everyone in a payroll run while it is finalized, so a cancellation can't slip in. */
export async function lockEncashmentsOfRun(tx: Db, runId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "leave_encashments" WHERE "status" = 'APPROVED' AND "employee_id" IN (SELECT "employee_id" FROM "payslips" WHERE "run_id" = ${runId}::uuid) ORDER BY "id" FOR UPDATE`;
}

/** Serialises balance checks for one employee (requests and approvals of encashment). */
async function lockEmployee(tx: Db, employeeId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "employees" WHERE "id" = ${employeeId}::uuid FOR UPDATE`;
}

const isPaidError = (e: unknown) => e instanceof Error && e.message.includes('paid in a finalized payroll');

/**
 * Leave encashment: HR asks to pay out unused days of a paid leave type that allows it; someone other than the
 * requester (and the employee) approves. Approved days leave the year's balance at once and are paid by the next
 * payroll of the campus, as an earning line valued at basic salary ÷ the month's working days × days.
 */
@Injectable()
export class LeaveEncashmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(access: AccessContext, user: AuthenticatedUser, r: Row) {
    const involved = r.requestedById === user.id || r.employee.userId === user.id;
    const approver = access.hasAtCampus('leave:approve', r.campusId);
    const paid = r.payments.find((p) => p.payslip.run.status === 'FINALIZED' || p.payslip.run.status === 'PAID');
    const draft = r.payments.find((p) => p.payslip.run.status === 'DRAFT');
    const { payments: _payments, ...rest } = r;
    return {
      ...rest,
      paidIn: paid ? { payslipId: paid.payslip.id, runId: paid.payslip.run.id, runNumber: paid.payslip.run.number, periodLabel: periodLabel(paid.payslip.run.period), amount: Number(paid.amount) } : null,
      inDraft: !paid && draft ? { runId: draft.payslip.run.id, runNumber: draft.payslip.run.number, amount: Number(draft.amount) } : null,
      canApprove: r.status === 'PENDING' && !involved && approver,
      canReject: r.status === 'PENDING' && !involved && access.hasAtCampus('leave:reject', r.campusId),
      canCancel: (r.status === 'PENDING' || (r.status === 'APPROVED' && !paid)) && r.employee.userId !== user.id && (r.requestedById === user.id || approver),
    };
  }

  /** Campus encashments for HR staff (full campus scope), plus the viewer's own. */
  async list(scope: DataScope, access: AccessContext, user: AuthenticatedUser, q: LeaveEncashmentListQuery) {
    const campusIds = q.mine ? [] : hrCampuses(scope, q.campusId);
    const visibility: Prisma.LeaveEncashmentWhereInput[] = [];
    if (campusIds.length) visibility.push({ campusId: { in: campusIds } });
    if (q.mine || !q.campusId) visibility.push({ employee: { userId: user.id } });
    if (!visibility.length) return paginated([], 0, q);
    const where: Prisma.LeaveEncashmentWhereInput = {
      organizationId: scope.organizationId,
      AND: [
        { OR: visibility },
        q.employeeId ? { employeeId: q.employeeId } : {},
        q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {},
        q.status ? { status: q.status } : {},
        q.year ? { year: q.year } : {},
        q.search
          ? {
              OR: [
                { employee: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { employee: { lastName: { contains: q.search, mode: 'insensitive' } } },
                { employee: { employeeNumber: { contains: q.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.leaveEncashment.findMany({ where, select: SELECT, orderBy: orderByFor(q, ['createdAt', 'days', 'status', 'year'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.leaveEncashment.count({ where }),
    ]);
    return paginated(present(items.map((r) => this.view(access, user, r))), total, q);
  }

  async create(scope: DataScope, access: AccessContext, user: AuthenticatedUser, input: LeaveEncashmentInput) {
    // Requested by HR for an employee of a campus where they have full scope.
    const employee = await this.prisma.employee.findFirst({ where: { id: input.employeeId, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!employee) throw new NotFoundException('Employee not found.');
    if (employee.status === 'SUSPENDED') throw new BadRequestException('Suspended employees are left out of payroll, so their leave cannot be encashed.');
    const today = await orgToday(this.prisma, scope.organizationId);
    if (employee.leftOn && fromDateOnly(employee.leftOn).slice(0, 7) < today.slice(0, 7)) throw new BadRequestException('This employee has left; leave is encashed through a payroll they are still part of.');
    const type = await this.prisma.leaveType.findFirst({ where: { id: input.leaveTypeId, organizationId: scope.organizationId, isActive: true } });
    if (!type) throw new BadRequestException('Choose an active leave type.');
    if (!type.allowsEncashment || !type.isPaid || type.daysPerYear === 0) throw new BadRequestException(`${type.name} cannot be encashed.`);
    const year = Number(today.slice(0, 4));
    const done = await this.prisma.$transaction(async (tx) => {
      await lockEmployee(tx, employee.id);
      await this.assertBalance(tx, employee, type, year, input.days, ['PENDING', 'APPROVED']);
      const r = await tx.leaveEncashment.create({
        data: { organizationId: scope.organizationId, campusId: employee.campusId, employeeId: employee.id, leaveTypeId: type.id, year, days: input.days, reason: input.reason, requestedById: user.id },
        select: SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'leave', entityType: 'LeaveEncashment', entityId: r.id, campusId: employee.campusId, summary: `Requested encashment of ${input.days} day(s) of ${type.name} (${year}) for ${employeeName(employee)}` },
        tx,
      );
      return r;
    });
    return present(this.view(access, user, done));
  }

  /** The year's allowance must cover leave taken plus encashed days; a type may also cap encashment per year. */
  private async assertBalance(
    tx: Db,
    employee: { id: string; joinDate: Date },
    type: { id: string; name: string; daysPerYear: number; carryForwardDays: number; createdAt: Date; maxEncashDays: number | null },
    year: number,
    days: number,
    statuses: ('PENDING' | 'APPROVED')[],
    excludeId?: string,
  ) {
    const [taken, { allowed }, cashed] = await Promise.all([
      daysTaken(tx, employee.id, type.id, year, statuses, { encashmentId: excludeId }),
      leaveAllowance(tx, employee, type, year),
      encashedDays(tx, employee.id, type.id, year, statuses, excludeId),
    ]);
    const pending = statuses.includes('PENDING') ? ' (requests and encashments awaiting approval included)' : '';
    if (taken + days > allowed) throw new ConflictException(`Only ${Math.max(0, allowed - taken)} of ${allowed} days of ${type.name} are left in ${year}${pending}.`);
    if (type.maxEncashDays !== null && cashed + days > type.maxEncashDays) {
      throw new ConflictException(`At most ${type.maxEncashDays} days of ${type.name} can be encashed in a year (${cashed} already${pending}).`);
    }
  }

  private async find(scope: DataScope, user: AuthenticatedUser, id: string) {
    const r = await this.prisma.leaveEncashment.findFirst({
      where: { id, organizationId: scope.organizationId, OR: [{ campusId: { in: hrCampuses(scope) } }, { employee: { userId: user.id } }, { requestedById: user.id }] },
      select: { ...SELECT, employeeId: true, leaveTypeId: true },
    });
    if (!r) throw new NotFoundException('Leave encashment not found.');
    return r;
  }

  async decide(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: LeaveDecisionInput) {
    const r = await this.find(scope, user, id);
    const approve = input.decision === 'APPROVED';
    if (!access.hasAtCampus(approve ? 'leave:approve' : 'leave:reject', r.campusId)) throw new ForbiddenException(`You can't ${approve ? 'approve' : 'reject'} leave encashment at this campus.`);
    if (r.requestedById === user.id || r.employee.userId === user.id) throw new ForbiddenException("You can't decide an encashment you requested or that pays you.");
    if (r.status !== 'PENDING') throw new ConflictException('This encashment has already been decided.');
    const today = await orgToday(this.prisma, scope.organizationId);
    const done = await this.prisma.$transaction(async (tx) => {
      if (approve) {
        await lockEmployee(tx, r.employeeId);
        const [type, employee] = await Promise.all([
          tx.leaveType.findUniqueOrThrow({ where: { id: r.leaveTypeId } }),
          tx.employee.findUniqueOrThrow({ where: { id: r.employeeId }, select: { id: true, joinDate: true } }),
        ]);
        await this.assertBalance(tx, employee, type, r.year, Number(r.days), ['APPROVED'], r.id);
      }
      // Approved now: paid by the payroll of this month, or the next one if this month's is already finalized.
      const res = await tx.leaveEncashment.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: input.decision, decidedById: user.id, decidedAt: new Date(), decisionNote: input.note, fromPeriod: approve ? today.slice(0, 7) : null },
      });
      if (res.count === 0) throw new ConflictException('This encashment has already been decided.');
      await this.audit.record(
        {
          action: approve ? 'APPROVE' : 'REJECT',
          module: 'leave',
          entityType: 'LeaveEncashment',
          entityId: id,
          campusId: r.campusId,
          summary: `${approve ? 'Approved' : 'Rejected'} encashment of ${Number(r.days)} day(s) of ${r.leaveType.name} for ${employeeName(r.employee)}${input.note ? `: ${input.note}` : ''}`,
        },
        tx,
      );
      return tx.leaveEncashment.findUniqueOrThrow({ where: { id }, select: SELECT });
    });
    return present(this.view(access, user, done));
  }

  /** Withdraw a request, or undo an approval that no finalized payroll has paid yet. */
  async cancel(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: CancelLeaveInput) {
    const r = await this.find(scope, user, id);
    const v = this.view(access, user, r);
    if (!v.canCancel) {
      if (v.paidIn) throw new ConflictException(`This encashment was paid in payroll ${v.paidIn.runNumber}, so it can no longer change.`);
      if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw new ConflictException('This encashment is no longer open.');
      throw new ForbiddenException("You can't cancel this encashment.");
    }
    try {
      const done = await this.prisma.$transaction(async (tx) => {
        const res = await tx.leaveEncashment.updateMany({
          where: { id, status: r.status },
          data: { status: 'CANCELLED', cancelledById: user.id, cancelledAt: new Date(), cancelReason: input.reason },
        });
        if (res.count === 0) throw new ConflictException('This encashment was changed by someone else. Reload and try again.');
        await this.audit.record(
          { action: 'CANCEL', module: 'leave', entityType: 'LeaveEncashment', entityId: id, campusId: r.campusId, summary: `Cancelled encashment of ${Number(r.days)} day(s) of ${r.leaveType.name} for ${employeeName(r.employee)}: ${input.reason}` },
          tx,
        );
        return tx.leaveEncashment.findUniqueOrThrow({ where: { id }, select: SELECT });
      });
      return present(this.view(access, user, done));
    } catch (e) {
      // A payroll finalized between our check and the update: the database guard refuses the change.
      if (isPaidError(e)) throw new ConflictException('This encashment was paid in a finalized payroll, so it can no longer change.');
      throw e;
    }
  }
}
