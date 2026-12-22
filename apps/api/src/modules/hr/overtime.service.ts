import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { employeeName, monthRange } from '@school/shared';
import type { LeaveDecisionInput, OvertimeInput, OvertimeListQuery } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { EMPLOYEE_BRIEF, employedRange, hrCampuses } from './hr.helpers.js';
import { payrollLocked } from './staff-attendance.service.js';

const SELECT = {
  id: true,
  campusId: true,
  date: true,
  hours: true,
  reason: true,
  status: true,
  decisionNote: true,
  requestedById: true,
  createdAt: true,
  employee: { select: { ...EMPLOYEE_BRIEF, userId: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.OvertimeEntrySelect;

/** Overtime: recorded by HR, approved by someone else, paid with the payroll of that month. */
@Injectable()
export class OvertimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private actions(access: AccessContext, user: AuthenticatedUser, r: { campusId: string; status: string; requestedById: string; employee: { userId: string | null } }) {
    const involved = r.requestedById === user.id || r.employee.userId === user.id;
    const approver = access.hasAtCampus('staff_attendance:approve', r.campusId);
    return {
      canApprove: r.status === 'PENDING' && !involved && approver,
      canReject: r.status === 'PENDING' && !involved && access.hasAtCampus('staff_attendance:reject', r.campusId),
      canCancel: (r.status === 'PENDING' && (r.requestedById === user.id || approver)) || (r.status === 'APPROVED' && approver && r.employee.userId !== user.id),
    };
  }

  async list(scope: DataScope, access: AccessContext, user: AuthenticatedUser, q: OvertimeListQuery) {
    const range = q.period ? monthRange(q.period) : null;
    const where: Prisma.OvertimeEntryWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.employeeId ? { employeeId: q.employeeId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(range ? { date: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } } : {}),
      ...(q.search
        ? { employee: { OR: [{ firstName: { contains: q.search, mode: 'insensitive' } }, { lastName: { contains: q.search, mode: 'insensitive' } }, { employeeNumber: { contains: q.search, mode: 'insensitive' } }] } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.overtimeEntry.findMany({ where, select: SELECT, orderBy: orderByFor(q, ['date', 'createdAt', 'hours'], [{ date: 'desc' }, { createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.overtimeEntry.count({ where }),
    ]);
    return paginated(present(items.map((r) => ({ ...r, ...this.actions(access, user, r) }))), total, q);
  }

  async create(scope: DataScope, user: AuthenticatedUser, input: OvertimeInput) {
    const e = await this.prisma.employee.findFirst({ where: { id: input.employeeId, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!e) throw new NotFoundException('Employee not found.');
    if (input.date > (await orgToday(this.prisma, scope.organizationId))) throw new BadRequestException('Overtime cannot be recorded for a future date.');
    if (e.status === 'SUSPENDED' || !employedRange(e, { startDate: input.date, endDate: input.date })) throw new BadRequestException('The employee was not working here on that date.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertOpen(tx, e.campusId, input.date);
        const r = await tx.overtimeEntry.create({
          data: { organizationId: scope.organizationId, campusId: e.campusId, employeeId: e.id, date: toDateOnly(input.date), hours: input.hours, reason: input.reason, requestedById: user.id },
          select: SELECT,
        });
        await this.audit.record({ action: 'CREATE', module: 'staff_attendance', entityType: 'OvertimeEntry', entityId: r.id, campusId: e.campusId, summary: `Recorded ${input.hours} h overtime for ${employeeName(e)} on ${input.date}` }, tx);
        return present(r);
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Overtime for this employee and date is already recorded.');
      throw err;
    }
  }

  async decide(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: LeaveDecisionInput) {
    const r = await this.find(scope, id);
    if (!access.hasAtCampus(input.decision === 'APPROVED' ? 'staff_attendance:approve' : 'staff_attendance:reject', r.campusId)) throw new ForbiddenException('You do not have permission to make this decision.');
    if (r.requestedById === user.id || r.employee.userId === user.id) throw new ForbiddenException("You can't decide overtime you recorded or worked yourself.");
    if (r.status !== 'PENDING') throw new ConflictException('This overtime has already been decided.');
    return this.move(id, 'PENDING', { status: input.decision, decidedById: user.id, decidedAt: new Date(), decisionNote: input.note }, r, input.decision === 'APPROVED' ? 'APPROVE' : 'REJECT', input.decision === 'APPROVED');
  }

  /** Withdraw a request, or undo an approval while the month's payroll is still open. */
  async cancel(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string) {
    const r = await this.find(scope, id);
    if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw new ConflictException('This overtime is no longer open.');
    if (!this.actions(access, user, r).canCancel) throw new ForbiddenException("You can't cancel this overtime.");
    return this.move(id, r.status, { status: 'CANCELLED' }, r, 'CANCEL', r.status === 'APPROVED');
  }

  private move(id: string, from: 'PENDING' | 'APPROVED', data: Prisma.OvertimeEntryUncheckedUpdateManyInput, r: Awaited<ReturnType<OvertimeService['find']>>, action: 'APPROVE' | 'REJECT' | 'CANCEL', affectsPay: boolean) {
    const date = fromDateOnly(r.date);
    return this.prisma.$transaction(async (tx) => {
      if (affectsPay) await this.assertOpen(tx, r.employee.campusId, date);
      const { count } = await tx.overtimeEntry.updateMany({ where: { id, status: from }, data });
      if (!count) throw new ConflictException('This overtime was changed by someone else. Reload and try again.');
      await this.audit.record({ action, module: 'staff_attendance', entityType: 'OvertimeEntry', entityId: id, campusId: r.campusId, summary: `${{ APPROVE: 'Approved', REJECT: 'Rejected', CANCEL: 'Cancelled' }[action]} ${Number(r.hours)} h overtime for ${employeeName(r.employee)} on ${date}` }, tx);
      return present(await tx.overtimeEntry.findUniqueOrThrow({ where: { id }, select: SELECT }));
    });
  }

  private async assertOpen(tx: Prisma.TransactionClient, campusId: string, date: string) {
    if (await payrollLocked(tx, campusId, date.slice(0, 7))) throw new ConflictException('Payroll for this month is finalized, so its overtime is locked.');
  }

  private async find(scope: DataScope, id: string) {
    const r = await this.prisma.overtimeEntry.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } }, select: SELECT });
    if (!r) throw new NotFoundException('Overtime not found.');
    return r;
  }
}
