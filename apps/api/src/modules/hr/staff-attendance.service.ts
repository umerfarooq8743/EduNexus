import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { STAFF_ATTENDANCE_STATUSES, employeeName, monthRange, type StaffAttendanceStatus } from '@school/shared';
import type { MarkStaffAttendanceInput, StaffAttendanceReportQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { orgToday } from '../finance/finance.helpers.js';
import { EMPLOYEE_BRIEF, assertHrCampus, employedRange, hrCampuses, loadCalendar, workingDatesIn } from './hr.helpers.js';

type Db = Prisma.TransactionClient;

/** Employees expected at work on `date` at a campus: employed that day and not suspended. */
const onRollWhere = (organizationId: string, campusId: string, date: string): Prisma.EmployeeWhereInput => ({
  organizationId,
  campusId,
  status: { not: 'SUSPENDED' },
  joinDate: { lte: toDateOnly(date) },
  OR: [{ leftOn: null }, { leftOn: { gte: toDateOnly(date) } }],
});

/** A finalized (or paid) payroll locks the month's attendance, because pay was calculated from it. */
export async function payrollLocked(db: Db, campusId: string, period: string): Promise<boolean> {
  const run = await db.payrollRun.findFirst({ where: { campusId, period, status: { in: ['FINALIZED', 'PAID'] } }, select: { id: true } });
  return run !== null;
}

@Injectable()
export class StaffAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async register(scope: DataScope, access: AccessContext, campusId: string, date: string) {
    assertHrCampus(scope, campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    const cal = await loadCalendar(this.prisma, scope.organizationId, campusId, { startDate: date, endDate: date });
    const [employees, records, leave, locked] = await Promise.all([
      this.prisma.employee.findMany({ where: onRollWhere(scope.organizationId, campusId, date), select: EMPLOYEE_BRIEF, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] }),
      this.prisma.staffAttendance.findMany({
        where: { campusId, date: toDateOnly(date) },
        select: { employeeId: true, status: true, checkIn: true, checkOut: true, note: true, source: true, updatedAt: true, markedBy: { select: { firstName: true, lastName: true } }, device: { select: { name: true } } },
      }),
      this.prisma.leaveRequest.findMany({
        where: { campusId, status: 'APPROVED', startDate: { lte: toDateOnly(date) }, endDate: { gte: toDateOnly(date) } },
        select: { employeeId: true, isHalfDay: true, leaveType: { select: { name: true, isPaid: true } } },
      }),
      payrollLocked(this.prisma, campusId, date.slice(0, 7)),
    ]);
    const byEmployee = new Map(records.map((r) => [r.employeeId, r]));
    const leaveBy = new Map(leave.map((l) => [l.employeeId, { ...l.leaveType, isHalfDay: l.isHalfDay }]));
    const holiday = cal.holidays.length > 0;
    const workingDay = workingDatesIn({ startDate: date, endDate: date }, cal).length === 1;
    const past = date < today;
    return present({
      campusId,
      date,
      isWorkingDay: workingDay,
      isHoliday: holiday,
      isFuture: date > today,
      locked,
      canMark: workingDay && date <= today && !locked && access.hasAtCampus(past ? 'staff_attendance:edit' : 'staff_attendance:create', campusId),
      employees: employees.map((e) => ({ employee: e, record: byEmployee.get(e.id) ?? null, leave: leaveBy.get(e.id) ?? null })),
    });
  }

  async mark(scope: DataScope, access: AccessContext, user: AuthenticatedUser, input: MarkStaffAttendanceInput) {
    assertHrCampus(scope, input.campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    if (input.date > today) throw new BadRequestException('Attendance cannot be marked for a future date.');
    if (input.date < today && !access.hasAtCampus('staff_attendance:edit', input.campusId)) {
      throw new ForbiddenException('Changing attendance for past days needs the staff attendance edit permission.');
    }
    const cal = await loadCalendar(this.prisma, scope.organizationId, input.campusId, { startDate: input.date, endDate: input.date });
    if (cal.holidays.length) throw new BadRequestException(`${input.date} is a holiday.`);
    if (workingDatesIn({ startDate: input.date, endDate: input.date }, cal).length === 0) throw new BadRequestException(`${input.date} is not a working day.`);

    return this.prisma.$transaction(async (tx) => {
      if (await payrollLocked(tx, input.campusId, input.date.slice(0, 7))) {
        throw new ConflictException('Payroll for this month is finalized, so its attendance is locked.');
      }
      const ids = input.records.map((r) => r.employeeId);
      const [onRoll, leave] = await Promise.all([
        tx.employee.findMany({ where: { ...onRollWhere(scope.organizationId, input.campusId, input.date), id: { in: ids } }, select: { id: true } }),
        tx.leaveRequest.findMany({
          where: { employeeId: { in: ids }, status: 'APPROVED', isHalfDay: false, startDate: { lte: toDateOnly(input.date) }, endDate: { gte: toDateOnly(input.date) } },
          select: { employeeId: true },
        }),
      ]);
      const allowed = new Set(onRoll.map((e) => e.id));
      const onLeave = new Set(leave.map((l) => l.employeeId));
      const bad = input.records.find((r) => !allowed.has(r.employeeId));
      if (bad) throw new BadRequestException('Some employees are not on this campus roll for that date.');
      const leaveless = input.records.find((r) => r.status === 'ON_LEAVE' && !onLeave.has(r.employeeId));
      if (leaveless) throw new BadRequestException('"On leave" needs an approved full-day leave request covering that day. For half-day leave, mark a half day.');

      const date = toDateOnly(input.date);
      for (const r of input.records) {
        // A mark by hand replaces one made from punches, and punches never overwrite it afterwards.
        const data = { status: r.status, checkIn: r.checkIn, checkOut: r.checkOut, note: r.note, markedById: user.id, source: 'MANUAL' as const, deviceId: null };
        await tx.staffAttendance.upsert({
          where: { employeeId_date: { employeeId: r.employeeId, date } },
          create: { organizationId: scope.organizationId, campusId: input.campusId, employeeId: r.employeeId, date, ...data },
          update: data,
        });
      }
      const counts = Object.fromEntries(STAFF_ATTENDANCE_STATUSES.map((s) => [s, input.records.filter((r) => r.status === s).length]));
      await this.audit.record(
        {
          action: 'ATTENDANCE_MARKED',
          module: 'staff_attendance',
          entityType: 'StaffAttendance',
          entityId: input.campusId,
          campusId: input.campusId,
          summary: `Staff attendance for ${input.date}: ${input.records.length} employees (${counts.PRESENT} present, ${counts.LATE} late, ${counts.HALF_DAY} half day, ${counts.ABSENT} absent, ${counts.ON_LEAVE} on leave)`,
          after: { date: input.date, counts },
        },
        tx,
      );
      return { saved: input.records.length, counts };
    });
  }

  /** Monthly summary per employee: days by status and working days not yet marked. */
  async report(scope: DataScope, q: StaffAttendanceReportQuery) {
    const range = monthRange(q.period);
    const campusIds = hrCampuses(scope, q.campusId);
    const today = await orgToday(this.prisma, scope.organizationId);
    const employees = await this.prisma.employee.findMany({
      where: {
        organizationId: scope.organizationId,
        campusId: { in: campusIds },
        joinDate: { lte: toDateOnly(range.endDate) },
        OR: [{ leftOn: null }, { leftOn: { gte: toDateOnly(range.startDate) } }],
      },
      select: { ...EMPLOYEE_BRIEF, joinDate: true, leftOn: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    const records = await this.prisma.staffAttendance.findMany({
      where: { employeeId: { in: employees.map((e) => e.id) }, date: { gte: toDateOnly(range.startDate), lte: toDateOnly(range.endDate) } },
      select: { employeeId: true, date: true, status: true },
    });
    const cals = new Map<string, string[]>();
    for (const c of new Set(employees.map((e) => e.campusId))) {
      cals.set(c, workingDatesIn(range, await loadCalendar(this.prisma, scope.organizationId, c, range)));
    }
    const byEmployee = new Map<string, Map<string, StaffAttendanceStatus>>();
    for (const r of records) {
      if (!byEmployee.has(r.employeeId)) byEmployee.set(r.employeeId, new Map());
      byEmployee.get(r.employeeId)!.set(fromDateOnly(r.date), r.status);
    }
    const items = employees.map(({ joinDate, leftOn, ...e }) => {
      const employed = employedRange({ joinDate, leftOn }, range);
      const days = (cals.get(e.campusId) ?? []).filter((d) => employed && d >= employed.startDate && d <= employed.endDate && d <= today);
      const marks = byEmployee.get(e.id) ?? new Map<string, StaffAttendanceStatus>();
      const counts = Object.fromEntries(STAFF_ATTENDANCE_STATUSES.map((s) => [s, 0])) as Record<StaffAttendanceStatus, number>;
      for (const d of days) {
        const s = marks.get(d);
        if (s) counts[s] += 1;
      }
      const marked = days.filter((d) => marks.has(d)).length;
      return { employee: e, name: employeeName(e), workingDays: days.length, ...counts, unmarked: days.length - marked };
    });
    return present({ period: q.period, items });
  }
}
