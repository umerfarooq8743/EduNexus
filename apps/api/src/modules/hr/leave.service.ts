import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { carriedDays, employeeName, monthRange } from '@school/shared';
import { leaveTypeProblem, type CancelLeaveInput, type LeaveBalanceQuery, type LeaveDecisionInput, type LeaveListQuery, type LeaveRequestInput, type LeaveTypeInput, type ListQuery, type UpdateLeaveTypeInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { orgToday } from '../finance/finance.helpers.js';
import { ModuleApprovalsService, type ModuleDecision } from '../workflows/module-approvals.service.js';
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

const DECIDE_SELECT = { ...LEAVE_SELECT, leaveTypeId: true, employeeId: true } as const satisfies Prisma.LeaveRequestSelect;
type Deciding = Prisma.LeaveRequestGetPayload<{ select: typeof DECIDE_SELECT }>;

const isOverlapError = (e: unknown) => e instanceof Error && e.message.includes('leave_requests_no_overlap');

type TakenStatus = 'PENDING' | 'APPROVED';

/**
 * Days of a leave type an employee has used in a calendar year: leave requests plus encashed days, in the given
 * statuses. Encashed days come out of the same balance as leave taken.
 */
export async function daysTaken(db: Db, employeeId: string, leaveTypeId: string, year: number, statuses: TakenStatus[], exclude: { leaveId?: string; encashmentId?: string } = {}): Promise<number> {
  const [leave, encashed] = await Promise.all([
    db.leaveRequest.aggregate({
      where: {
        employeeId,
        leaveTypeId,
        status: { in: statuses },
        startDate: { gte: toDateOnly(`${year}-01-01`), lte: toDateOnly(`${year}-12-31`) },
        ...(exclude.leaveId ? { id: { not: exclude.leaveId } } : {}),
      },
      _sum: { days: true },
    }),
    encashedDays(db, employeeId, leaveTypeId, year, statuses, exclude.encashmentId),
  ]);
  return Number(leave._sum.days ?? 0) + encashed;
}

/** Days of a leave type encashed (or awaiting approval) in a year. */
export async function encashedDays(db: Db, employeeId: string, leaveTypeId: string, year: number, statuses: TakenStatus[], excludeId?: string): Promise<number> {
  const agg = await db.leaveEncashment.aggregate({
    where: { employeeId, leaveTypeId, year, status: { in: statuses }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    _sum: { days: true },
  });
  return Number(agg._sum.days ?? 0);
}

/**
 * Days of a type an employee may take in a year: the yearly allowance plus what is carried over from the year before.
 * Nothing is carried from a year in which the employee or the leave type wasn't there yet.
 */
export async function leaveAllowance(db: Db, employee: { id: string; joinDate: Date }, type: { id: string; daysPerYear: number; carryForwardDays: number; createdAt: Date }, year: number) {
  const before = `${year - 1}-12-31`;
  const carries = type.carryForwardDays > 0 && fromDateOnly(employee.joinDate) <= before && fromDateOnly(type.createdAt) <= before;
  const carried = carries ? carriedDays(type, await daysTaken(db, employee.id, type.id, year - 1, ['PENDING', 'APPROVED'])) : 0;
  return { carried, allowed: type.daysPerYear + carried };
}

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to leave requests, its last step approves the leave here.
    approvals.register('LEAVE_REQUEST', {
      noun: 'leave request',
      approve: async (tx, d) => this.settle(tx, d, 'APPROVED'),
      reject: async (tx, d) => this.settle(tx, d, 'REJECTED'),
      cancel: async (tx, d) => {
        const r = await this.pendingLeave(tx, d, false);
        const reason = (d.note ?? `Approval request ${d.request.number} was cancelled`).slice(0, 500);
        const res = await tx.leaveRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'CANCELLED', cancelledById: d.userId, cancelledAt: new Date(), cancelReason: reason } });
        if (res.count === 0) throw new ConflictException('This request was changed by someone else. Reload and try again.');
        await this.audit.record(
          { action: 'CANCEL', module: 'leave', entityType: 'LeaveRequest', entityId: r.id, campusId: r.campusId, summary: `Cancelled ${r.leaveType.name} for ${employeeName(r.employee)} with approval request ${d.request.number}: ${reason}` },
          tx,
        );
      },
      // The employee the leave is for never decides it, even when someone else (HR) requested it.
      excluded: async (db, ids) => {
        const rows = await db.leaveRequest.findMany({ where: { id: { in: ids } }, select: { id: true, employee: { select: { userId: true } } } });
        return new Map(rows.map((r) => [r.id, r.employee.userId ? [r.employee.userId] : []]));
      },
    });
  }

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
    const data = input.allowsEncashment ? input : { ...input, maxEncashDays: null };
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.leaveType.create({ data: { organizationId: scope.organizationId, ...data } });
      await this.audit.record({ action: 'CREATE', module: 'leave', entityType: 'LeaveType', entityId: t.id, summary: `Created leave type ${t.name} (${t.code})`, after: t }, tx);
      return t;
    });
  }

  async updateType(scope: DataScope, id: string, input: UpdateLeaveTypeInput) {
    const before = await this.prisma.leaveType.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!before) throw new NotFoundException('Leave type not found.');
    const allowsEncashment = input.allowsEncashment ?? before.allowsEncashment;
    const merged = {
      daysPerYear: input.daysPerYear ?? before.daysPerYear,
      isPaid: input.isPaid ?? before.isPaid,
      carryForwardDays: input.carryForwardDays ?? before.carryForwardDays,
      allowsEncashment,
      // Turning encashment off also drops its yearly limit.
      maxEncashDays: allowsEncashment ? (input.maxEncashDays !== undefined ? input.maxEncashDays : before.maxEncashDays) : null,
    };
    const problem = leaveTypeProblem(merged);
    if (problem) throw new BadRequestException(`${problem.message}.`);
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.leaveType.update({ where: { id }, data: { ...input, maxEncashDays: merged.maxEncashDays } });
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
    const links = await this.approvals.links(this.prisma, 'LEAVE_REQUEST', items.map((r) => r.id));
    return paginated(
      items.map((r) => {
        const workflow = links.get(r.id) ?? null;
        // While a workflow decides the leave, it is approved there, not here.
        const routed = workflow?.status === 'PENDING' ? { canApprove: false, canReject: false } : {};
        return present({ ...r, ...this.actions(access, user, today, r), ...routed, workflow });
      }),
      total,
      q,
    );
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
      const done = await this.prisma.$transaction(async (tx) => {
        const overlapping = await tx.leaveRequest.findFirst({
          where: { employeeId: employee.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: toDateOnly(input.endDate) }, endDate: { gte: toDateOnly(input.startDate) } },
          select: { id: true },
        });
        if (overlapping) throw new ConflictException('There is already a pending or approved leave request covering some of these days.');
        if (type.daysPerYear > 0) {
          const used = await daysTaken(tx, employee.id, type.id, Number(input.startDate.slice(0, 4)), ['PENDING', 'APPROVED']);
          const { allowed } = await leaveAllowance(tx, employee, type, Number(input.startDate.slice(0, 4)));
          if (used + days > allowed) {
            throw new ConflictException(`Only ${Math.max(0, allowed - used)} of ${allowed} days of ${type.name} are left this year (requests and encashments awaiting approval included).`);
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
        const requestId = await this.approvals.start(tx, {
          module: 'LEAVE_REQUEST',
          organizationId: scope.organizationId,
          campusId: employee.campusId,
          recordId: r.id,
          requestedById: user.id,
          title: `Leave for ${employeeName(employee)}: ${type.name}, ${input.startDate} to ${input.endDate}`,
          details: `${days} working day(s)${input.isHalfDay ? ' (half days)' : ''}.\nReason: ${input.reason}`,
        });
        return { requestId, leave: present(r) };
      });
      this.approvals.announce(done.requestId);
      return done.leave;
    } catch (e) {
      if (isOverlapError(e)) throw new ConflictException('There is already a pending or approved leave request covering some of these days.');
      throw e;
    }
  }

  private async findVisible(scope: DataScope, user: AuthenticatedUser, id: string) {
    const r = await this.prisma.leaveRequest.findFirst({
      where: { id, organizationId: scope.organizationId, OR: [{ campusId: { in: hrCampuses(scope) } }, { employee: { userId: user.id } }, { requestedById: user.id }] },
      select: DECIDE_SELECT,
    });
    if (!r) throw new NotFoundException('Leave request not found.');
    return r;
  }

  async decide(scope: DataScope, access: AccessContext, user: AuthenticatedUser, id: string, input: LeaveDecisionInput) {
    const r = await this.findVisible(scope, user, id);
    const permission = input.decision === 'APPROVED' ? 'leave:approve' : 'leave:reject';
    if (!access.hasAtCampus(permission, r.campusId)) throw new ForbiddenException(`You can't ${input.decision === 'APPROVED' ? 'approve' : 'reject'} leave at this campus.`);
    if (r.employee.userId === user.id || r.requestedById === user.id) throw new ForbiddenException("You can't decide your own leave request.");
    await this.approvals.assertNotRouted(this.prisma, 'LEAVE_REQUEST', id);
    if (r.status !== 'PENDING') throw new ConflictException('This request has already been decided.');
    const done = await this.prisma.$transaction((tx) => this.applyDecision(tx, r, user.id, input.decision, input.note ?? null));
    this.events.fire('Leave decision', () => this.events.leaveDecided(id));
    return done;
  }

  /** Approval re-checks the balance and the payroll lock; both decisions are audited. */
  private async applyDecision(tx: Db, r: Deciding, userId: string, decision: LeaveDecisionInput['decision'], note: string | null, via = '') {
    const id = r.id;
    if (decision === 'APPROVED') {
      const type = await tx.leaveType.findUniqueOrThrow({ where: { id: r.leaveTypeId } });
      if (type.daysPerYear > 0) {
        const used = await daysTaken(tx, r.employeeId, type.id, Number(fromDateOnly(r.startDate).slice(0, 4)), ['APPROVED'], { leaveId: r.id });
        const { allowed } = await leaveAllowance(tx, await tx.employee.findUniqueOrThrow({ where: { id: r.employeeId }, select: { id: true, joinDate: true } }), type, Number(fromDateOnly(r.startDate).slice(0, 4)));
        if (used + Number(r.days) > allowed) throw new ConflictException(`Approving would exceed the ${allowed} days of ${type.name} allowed this year (${used} already approved).`);
      }
      if (!type.isPaid || r.isHalfDay) await this.assertMonthsOpen(tx, r.campusId, fromDateOnly(r.startDate), fromDateOnly(r.endDate));
    }
    const res = await tx.leaveRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: decision, decidedById: userId, decidedAt: new Date(), decisionNote: note },
    });
    if (res.count === 0) throw new ConflictException('This request has already been decided.');
    await this.audit.record(
      {
        action: decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
        module: 'leave',
        entityType: 'LeaveRequest',
        entityId: id,
        campusId: r.campusId,
        summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} ${Number(r.days)} day(s) of ${r.leaveType.name} for ${employeeName(r.employee)}${via}${note ? `: ${note}` : ''}`,
      },
      tx,
    );
    return present(await tx.leaveRequest.findUniqueOrThrow({ where: { id }, select: LEAVE_SELECT }));
  }

  /** The leave a workflow is finishing (its row is already locked): still pending, and never decided by the employee or the requester. */
  private async pendingLeave(tx: Db, d: ModuleDecision, deciding = true) {
    const r = await tx.leaveRequest.findUniqueOrThrow({ where: { id: d.recordId }, select: DECIDE_SELECT });
    if (r.status !== 'PENDING') throw new ConflictException('This request has already been decided.');
    if (deciding && (r.employee.userId === d.userId || r.requestedById === d.userId)) throw new ForbiddenException("You can't decide your own leave request.");
    return r;
  }

  /** The workflow's last step approved, or a step rejected: decide the leave and tell the employee after commit. */
  private async settle(tx: Db, d: ModuleDecision, decision: LeaveDecisionInput['decision']) {
    const r = await this.pendingLeave(tx, d);
    await this.applyDecision(tx, r, d.userId, decision, d.note, ` through ${d.request.number}`);
    return () => this.events.fire('Leave decision', () => this.events.leaveDecided(r.id));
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
      await this.approvals.cancelForRecord(tx, 'LEAVE_REQUEST', id, user.id, input.reason);
      return present(await tx.leaveRequest.findUniqueOrThrow({ where: { id }, select: LEAVE_SELECT }));
    });
  }

  /** Allowance, approved, pending, encashed and remaining days per active leave type for one employee and year. */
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
    const [types, sums, encashed] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { organizationId: scope.organizationId, isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.leaveRequest.groupBy({
        by: ['leaveTypeId', 'status'],
        where: { employeeId: employee.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { gte: toDateOnly(`${year}-01-01`), lte: toDateOnly(`${year}-12-31`) } },
        _sum: { days: true },
      }),
      this.prisma.leaveEncashment.groupBy({ by: ['leaveTypeId', 'status'], where: { employeeId: employee.id, year, status: { in: ['PENDING', 'APPROVED'] } }, _sum: { days: true } }),
    ]);
    const sum = (typeId: string, status: string) => sums.find((s) => s.leaveTypeId === typeId && s.status === status)?._sum.days ?? 0;
    const cashed = (typeId: string, status: string) => Number(encashed.find((s) => s.leaveTypeId === typeId && s.status === status)?._sum.days ?? 0);
    const allowances = new Map(await Promise.all(types.map(async (t) => [t.id, await leaveAllowance(this.prisma, employee, t, year)] as const)));
    const { joinDate: _joined, ...brief } = employee;
    return {
      employee: brief,
      year,
      items: types.map((t) => {
        const approved = Number(sum(t.id, 'APPROVED'));
        const pending = Number(sum(t.id, 'PENDING'));
        // Encashed days (approved, or awaiting approval) come out of the same allowance as leave.
        const encashedDays = cashed(t.id, 'APPROVED');
        const encashPending = cashed(t.id, 'PENDING');
        const { allowed, carried } = allowances.get(t.id)!;
        return {
          leaveType: { id: t.id, name: t.name, code: t.code, isPaid: t.isPaid, allowsEncashment: t.allowsEncashment, maxEncashDays: t.maxEncashDays },
          allowed: t.daysPerYear ? allowed : null,
          carried,
          approved,
          pending,
          encashed: encashedDays,
          encashPending,
          remaining: t.daysPerYear ? Math.max(0, allowed - approved - pending - encashedDays - encashPending) : null,
        };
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
