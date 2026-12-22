import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { carriedDays, employeeName, monthRange } from '@school/shared';
import type { CancelLeaveInput, LeaveBalanceQuery, LeaveDecisionInput, LeaveListQuery, LeaveRequestInput, LeaveTypeInput, ListQuery, UpdateLeaveTypeInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { orgToday } from '../finance/finance.helpers.js';
import { EMPLOYEE_BRIEF, hrCampuses, loadCalendar, workingDatesIn } from './hr.helpers.js';
import { payrollLocked } from './staff-attendance.service.js';

type Db = Prisma.TransactionClient;

const LEAVE_SELECT = {
  id: true,
  campusId: true,
  startDate: true,
  endDate: true,
  days: true,
  isHalfDay: true,
  reason: true,
  status: true,
  decidedAt: true,
  decisionNote: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  requestedById: true,
  employee: { select: { ...EMPLOYEE_BRIEF, userId: true } },
  leaveType: { select: { id: true, name: true, code: true, isPaid: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, firstName: true, lastName: true } },
  cancelledBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.LeaveRequestSelect;

const isOverlapError = (e: unknown) => e instanceof Error && e.message.includes('leave_requests_no_overlap');

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  // ── Leave types (organization-wide) ────────────────────────────────────────

  async listTypes(scope: DataScope, q: ListQuery) {
    const where: Prisma.LeaveTypeWhereInput = {
      organizationId: scope.organizationId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.leaveType.findMany({ where, orderBy: orderByFor(q, ['name', 'code', 'daysPerYear'], [{ name: 'asc' }]), ...pageArgs(q) }),
      this.prisma.leaveType.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async createType(scope: DataScope, input: LeaveTypeInput) {
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.leaveType.create({ data: { organizationId: scope.organizationId, ...input } });
      await this.audit.record({ action: 'CREATE', module: 'leave', entityType: 'LeaveType', entityId: t.id, summary: `Created leave type ${t.name} (${t.code})`, after: t }, tx);
      return t;
    });
  }

  async updateType(scope: DataScope, id: string, input: UpdateLeaveTypeInput) {
    const before = await this.prisma.leaveType.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!before) throw new NotFoundException('Leave type not found.');
    if ((input.carryForwardDays ?? before.carryForwardDays) > (input.daysPerYear ?? before.daysPerYear)) throw new BadRequestException('Carry forward at most the days allowed per year.');
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.leaveType.update({ where: { id }, data: input });
      await this.audit.record({ action: 'UPDATE', module: 'leave', entityType: 'LeaveType', entityId: id, summary: `Updated leave type ${t.name}`, before, after: t }, tx);
      return t;
    });
  }

  async removeType(scope: DataScope, id: string) {
    const t = await this.prisma.leaveType.findFirst({ where: { id, organizationId: scope.organizationId }, include: { _count: { select: { requests: true } } } });
    if (!t) throw new NotFoundException('Leave type not found.');
    if (t._count.requests) throw new ConflictException('This leave type has requests. Deactivate it instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.leaveType.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'leave', entityType: 'LeaveType', entityId: id, summary: `Deleted leave type ${t.name}` }, tx);
    });
  }

  // ── Requests ───────────────────────────────────────────────────────────────

  /** The employee record linked to the signed-in user, if any. */
  async myEmployee(organizationId: string, userId: string) {
    return this.prisma.employee.findFirst({ where: { organizationId, userId }, select: { ...EMPLOYEE_BRIEF, joinDate: true, leftOn: true } });
  }

  private actions(access: AccessContext, user: AuthenticatedUser, today: string, r: { campusId: string; status: string; startDate: Date; requestedById: string; employee: { userId: string | null } }) {
    const own = r.employee.userId === user.id || r.requestedById === user.id;
    const approver = access.hasAtCampus('leave:approve', r.campusId);
    const future = fromDateOnly(r.startDate) > today;
    return {
      canApprove: r.status === 'PENDING' && !own && approver,
      canReject: r.status === 'PENDING' && !own && access.hasAtCampus('leave:reject', r.campusId),
      canCancel: (r.status === 'PENDING' || (r.status === 'APPROVED' && future)) && (own || approver),
    };
  }

  /** Campus requests for HR staff (full campus scope), plus the viewer's own requests for everyone. */
  async list(scope: DataScope, access: AccessContext, user: AuthenticatedUser, q: LeaveListQuery) {
    const campusIds = q.mine ? [] : hrCampuses(scope, q.campusId);
    const visibility: Prisma.LeaveRequestWhereInput[] = [];
    if (campusIds.length) visibility.push({ campusId: { in: campusIds } });
    if (q.mine || !q.campusId) visibility.push({ employee: { userId: user.id } });
    if (!visibility.length) return paginated([], 0, q);
    const where: Prisma.LeaveRequestWhereInput = {
      organizationId: scope.organizationId,
      AND: [
        { OR: visibility },
        q.employeeId ? { employeeId: q.employeeId } : {},
        q.leaveTypeId ? { leaveTypeId: q.leaveTypeId } : {},
        q.status ? { status: q.status } : {},
        q.search
          ? {
              OR: [
                { employee: { firstName: { contains: q.search, mode: 'insensitive' } } },
                { employee: { lastName: { contains: q.search, mode: 'insensitive' } } },
                { employee: { employeeNumber: { contains: q.search, mode: 'insensitive' } } },
                { reason: { contains: q.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const today = await orgToday(this.prisma, scope.organizationId);
    const [items, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({ where, select: LEAVE_SELECT, orderBy: orderByFor(q, ['startDate', 'createdAt', 'status'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    return paginated(
      items.map((r) => present({ ...r, ...this.actions(access, user, today, r) })),
      total,
      q,
    );
  }

  private async usedDays(db: Db, employeeId: string, leaveTypeId: string, year: number, statuses: ('PENDING' | 'APPROVED')[], excludeId?: string) {
    const agg = await db.leaveRequest.aggregate({
      where: {
        employeeId,
        leaveTypeId,
        status: { in: statuses },
        startDate: { gte: toDateOnly(`${year}-01-01`), lte: toDateOnly(`${year}-12-31`) },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      _sum: { days: true },
    });
    return Number(agg._sum.days ?? 0);
  }

  /**
   * Days of a type an employee may take in a year: the yearly allowance plus what is carried over from the year before.
   * Nothing is carried from a year in which the employee or the leave type wasn't there yet.
   */
  private async allowance(db: Db, employee: { id: string; joinDate: Date }, type: { id: string; daysPerYear: number; carryForwardDays: number; createdAt: Date }, year: number) {
    const before = `${year - 1}-12-31`;
    const carries = type.carryForwardDays > 0 && fromDateOnly(employee.joinDate) <= before && fromDateOnly(type.createdAt) <= before;
    const carried = carries ? carriedDays(type, await this.usedDays(db, employee.id, type.id, year - 1, ['PENDING', 'APPROVED'])) : 0;
    return { carried, allowed: type.daysPerYear + carried };
  }

  async create(scope: DataScope, user: AuthenticatedUser, input: LeaveRequestInput) {
    const employee = input.employeeId
      ? await this.prisma.employee.findFirst({ where: { id: input.employeeId, organizationId: scope.organizationId } })
      : await this.prisma.employee.findFirst({ where: { organizationId: scope.organizationId, userId: user.id } });
    if (!employee) throw new NotFoundException(input.employeeId ? 'Employee not found.' : 'Your account is not linked to an employee record.');
    const self = employee.userId === user.id;
    // Applying for someone else needs leave:create with full scope at their campus.
    if (!self && !hrCampuses(scope).includes(employee.campusId)) throw new NotFoundException('Employee not found.');
    if (employee.status === 'SUSPENDED') throw new BadRequestException('Suspended employees cannot apply for leave.');
    if (input.startDate < fromDateOnly(employee.joinDate) || (employee.leftOn && input.endDate > fromDateOnly(employee.leftOn))) {
      throw new BadRequestException('The leave must fall within the employment period.');
    }
    if (input.startDate.slice(0, 4) !== input.endDate.slice(0, 4)) throw new BadRequestException('Split leave that crosses into a new year into two requests.');
    const type = await this.prisma.leaveType.findFirst({ where: { id: input.leaveTypeId, organizationId: scope.organizationId, isActive: true } });
    if (!type) throw new BadRequestException('Choose an active leave type.');
    const cal = await loadCalendar(this.prisma, scope.organizationId, employee.campusId, input);
    const workingDays = workingDatesIn(input, cal).length;
    const days = input.isHalfDay ? workingDays * 0.5 : workingDays;
    if (days === 0) throw new BadRequestException('Those dates have no working days.');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const overlapping = await tx.leaveRequest.findFirst({
          where: { employeeId: employee.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: toDateOnly(input.endDate) }, endDate: { gte: toDateOnly(input.startDate) } },
          select: { id: true },
        });
        if (overlapping) throw new ConflictException('There is already a pending or approved leave request covering some of these days.');
        if (type.daysPerYear > 0) {
          const used = await this.usedDays(tx, employee.id, type.id, Number(input.startDate.slice(0, 4)), ['PENDING', 'APPROVED']);
          const { allowed } = await this.allowance(tx, employee, type, Number(input.startDate.slice(0, 4)));
          if (used + days > allowed) {
            throw new ConflictException(`Only ${Math.max(0, allowed - used)} of ${allowed} days of ${type.name} are left this year (requests awaiting approval included).`);
          }
        }
        const r = await tx.leaveRequest.create({
          data: {
            organizationId: scope.organizationId,
            campusId: employee.campusId,
            employeeId: employee.id,
            leaveTypeId: type.id,
            startDate: toDateOnly(input.startDate),
            endDate: toDateOnly(input.endDate),
            days,
            isHalfDay: input.isHalfDay,
            reason: input.reason,
            requestedById: user.id,
          },
          select: LEAVE_SELECT,
        });
        await this.audit.record(
          {
            action: 'CREATE',
            module: 'leave',
            entityType: 'LeaveRequest',
            entityId: r.id,
            campusId: employee.campusId,
            summary: `${employeeName(employee)} requested ${days} day(s) of ${type.name}, ${input.startDate} to ${input.endDate}`,
          },
          tx,
        );
        return present(r);
      });
    } catch (e) {
      if (isOverlapError(e)) throw new ConflictException('There is already a pending or approved leave request covering some of these days.');
      throw e;
    }
  }

  private async findVisible(scope: DataScope, user: AuthenticatedUser, id: string) {
    const r = await this.prisma.leaveRequest.findFirst({
      where: { id, organizationId: scope.organizationId, OR: [{ campusId: { in: hrCampuses(scope) } }, { employee: { userId: user.id } }, { requestedById: user.id }] },
      select: { ...LEAVE_SELECT, leaveTypeId: true, employeeId: true },
    });
    if (!r) throw new NotFoundException('Leave request not found.');
    return r;
  }

  async decide(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: LeaveDecisionInput) {
    const r = await this.findVisible(scope, user, id);
    const permission = input.decision === 'APPROVED' ? 'leave:approve' : 'leave:reject';
    if (!access.hasAtCampus(permission, r.campusId)) throw new ForbiddenException(`You can't ${input.decision === 'APPROVED' ? 'approve' : 'reject'} leave at this campus.`);
    if (r.employee.userId === user.id || r.requestedById === user.id) throw new ForbiddenException("You can't decide your own leave request.");
    if (r.status !== 'PENDING') throw new ConflictException('This request has already been decided.');
    const name = employeeName(r.employee);
    const done = await this.prisma.$transaction(async (tx) => {
      if (input.decision === 'APPROVED') {
        const type = await tx.leaveType.findUniqueOrThrow({ where: { id: r.leaveTypeId } });
        if (type.daysPerYear > 0) {
          const used = await this.usedDays(tx, r.employeeId, type.id, Number(fromDateOnly(r.startDate).slice(0, 4)), ['APPROVED'], r.id);
          const { allowed } = await this.allowance(tx, await tx.employee.findUniqueOrThrow({ where: { id: r.employeeId }, select: { id: true, joinDate: true } }), type, Number(fromDateOnly(r.startDate).slice(0, 4)));
          if (used + Number(r.days) > allowed) throw new ConflictException(`Approving would exceed the ${allowed} days of ${type.name} allowed this year (${used} already approved).`);
        }
        if (!type.isPaid || r.isHalfDay) await this.assertMonthsOpen(tx, r.campusId, fromDateOnly(r.startDate), fromDateOnly(r.endDate));
      }
      const res = await tx.leaveRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: input.decision, decidedById: user.id, decidedAt: new Date(), decisionNote: input.note },
      });
      if (res.count === 0) throw new ConflictException('This request has already been decided.');
      await this.audit.record(
        {
          action: input.decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
          module: 'leave',
          entityType: 'LeaveRequest',
          entityId: id,
          campusId: r.campusId,
          summary: `${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${Number(r.days)} day(s) of ${r.leaveType.name} for ${name}${input.note ? `: ${input.note}` : ''}`,
        },
        tx,
      );
      return present(await tx.leaveRequest.findUniqueOrThrow({ where: { id }, select: LEAVE_SELECT }));
    });
    this.events.fire('Leave decision', () => this.events.leaveDecided(id));
    return done;
  }

  /** Unpaid leave and half days change pay, so they can't be approved or withdrawn inside a finalized payroll month. */
  private async assertMonthsOpen(db: Db, campusId: string, start: string, end: string) {
    for (const period of new Set([start.slice(0, 7), end.slice(0, 7)])) {
      if (await payrollLocked(db, campusId, period)) throw new ConflictException(`Payroll for ${period} is finalized, so unpaid and half-day leave in that month can't change.`);
    }
  }

  async cancel(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: CancelLeaveInput) {
    const r = await this.findVisible(scope, user, id);
    const today = await orgToday(this.prisma, scope.organizationId);
    const { canCancel } = this.actions(access, user, today, r);
    if (!canCancel) {
      if (r.status === 'APPROVED') throw new ConflictException('Approved leave can only be cancelled before it starts.');
      if (r.status !== 'PENDING') throw new ConflictException('This request is no longer open.');
      throw new ForbiddenException("You can't cancel this request.");
    }
    return this.prisma.$transaction(async (tx) => {
      if (r.status === 'APPROVED' && (!r.leaveType.isPaid || r.isHalfDay)) await this.assertMonthsOpen(tx, r.campusId, fromDateOnly(r.startDate), fromDateOnly(r.endDate));
      const res = await tx.leaveRequest.updateMany({
        where: { id, status: r.status },
        data: { status: 'CANCELLED', cancelledById: user.id, cancelledAt: new Date(), cancelReason: input.reason },
      });
      if (res.count === 0) throw new ConflictException('This request was changed by someone else. Reload and try again.');
      await this.audit.record(
        { action: 'CANCEL', module: 'leave', entityType: 'LeaveRequest', entityId: id, campusId: r.campusId, summary: `Cancelled ${r.leaveType.name} for ${employeeName(r.employee)}: ${input.reason}` },
        tx,
      );
      return present(await tx.leaveRequest.findUniqueOrThrow({ where: { id }, select: LEAVE_SELECT }));
    });
  }

  /** Allowance, approved, pending and remaining days per active leave type for one employee and year. */
  async balances(scope: DataScope, user: AuthenticatedUser, q: LeaveBalanceQuery) {
    const employee = q.employeeId
      ? await this.prisma.employee.findFirst({
          where: { id: q.employeeId, organizationId: scope.organizationId, OR: [{ campusId: { in: hrCampuses(scope) } }, { userId: user.id }] },
          select: { ...EMPLOYEE_BRIEF, joinDate: true },
        })
      : await this.prisma.employee.findFirst({ where: { organizationId: scope.organizationId, userId: user.id }, select: { ...EMPLOYEE_BRIEF, joinDate: true } });
    if (!employee) {
      if (q.employeeId) throw new NotFoundException('Employee not found.');
      return { employee: null, year: q.year ?? null, items: [] };
    }
    const year = q.year ?? Number((await orgToday(this.prisma, scope.organizationId)).slice(0, 4));
    const [types, sums] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { organizationId: scope.organizationId, isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.leaveRequest.groupBy({
        by: ['leaveTypeId', 'status'],
        where: { employeeId: employee.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { gte: toDateOnly(`${year}-01-01`), lte: toDateOnly(`${year}-12-31`) } },
        _sum: { days: true },
      }),
    ]);
    const sum = (typeId: string, status: string) => sums.find((s) => s.leaveTypeId === typeId && s.status === status)?._sum.days ?? 0;
    const allowances = new Map(await Promise.all(types.map(async (t) => [t.id, await this.allowance(this.prisma, employee, t, year)] as const)));
    const { joinDate: _joined, ...brief } = employee;
    return {
      employee: brief,
      year,
      items: types.map((t) => {
        const approved = Number(sum(t.id, 'APPROVED'));
        const pending = Number(sum(t.id, 'PENDING'));
        const { allowed, carried } = allowances.get(t.id)!;
        return { leaveType: { id: t.id, name: t.name, code: t.code, isPaid: t.isPaid }, allowed: t.daysPerYear ? allowed : null, carried, approved, pending, remaining: t.daysPerYear ? Math.max(0, allowed - approved - pending) : null };
      }),
    };
  }

  /** Approved leave per employee within a month that affects pay: unpaid leave, and half days of any kind. */
  static async payrollLeave(db: Db, employeeIds: string[], period: string): Promise<Map<string, { startDate: string; endDate: string; isPaid: boolean; isHalfDay: boolean }[]>> {
    const range = monthRange(period);
    const rows = await db.leaveRequest.findMany({
      where: {
        employeeId: { in: employeeIds },
        status: 'APPROVED',
        OR: [{ leaveType: { isPaid: false } }, { isHalfDay: true }],
        startDate: { lte: toDateOnly(range.endDate) },
        endDate: { gte: toDateOnly(range.startDate) },
      },
      select: { employeeId: true, startDate: true, endDate: true, isHalfDay: true, leaveType: { select: { isPaid: true } } },
    });
    const out = new Map<string, { startDate: string; endDate: string; isPaid: boolean; isHalfDay: boolean }[]>();
    for (const r of rows) {
      if (!out.has(r.employeeId)) out.set(r.employeeId, []);
      out.get(r.employeeId)!.push({ startDate: fromDateOnly(r.startDate), endDate: fromDateOnly(r.endDate), isPaid: r.leaveType.isPaid, isHalfDay: r.isHalfDay });
    }
    return out;
  }
}
