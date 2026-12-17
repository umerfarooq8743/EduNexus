import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type PermissionKey, attendanceRate, fromCents, toCents } from '@school/shared';
import type { CampusComparisonQuery } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { fullCampusIds, type Viewer } from '../access/record-scope.js';
import { orgToday } from '../finance/finance.helpers.js';

const n = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : typeof d === 'number' ? d : d.toNumber());
const round1 = (x: number) => Math.round(x * 10) / 10;
const pctOf = (part: number, whole: number) => (whole > 0 ? round1((100 * part) / whole) : null);
const money = (x: number) => fromCents(toCents(x));

export interface CampusMetrics {
  enrollment: { activeStudents: number; enrolledThisYear: number; left: number; retention: number | null } | null;
  admissions: { applications: number; admitted: number; conversion: number | null } | null;
  attendance: { rate: number | null; markedDays: number } | null;
  academics: { results: number; average: number | null; passRate: number | null } | null;
  fees: { billed: number; paid: number; collectionRate: number | null; outstanding: number; overdue: number; collectedInRange: number } | null;
  staff: { activeEmployees: number } | null;
  staffAttendance: { rate: number | null; markedDays: number } | null;
  payroll: { runs: number; gross: number; net: number } | null;
}

/** Which permission each comparison needs at a campus (with campus-wide record access). */
const METRIC_PERMISSIONS: Record<keyof CampusMetrics, PermissionKey> = {
  enrollment: 'students:view',
  admissions: 'admissions:view',
  attendance: 'student_attendance:view',
  academics: 'results:view',
  fees: 'fees:view',
  staff: 'employees:view',
  staffAttendance: 'staff_attendance:view',
  payroll: 'payroll:view',
};
const METRICS = Object.keys(METRIC_PERMISSIONS) as (keyof CampusMetrics)[];

/**
 * Side-by-side campus figures from live records. Only campuses where the viewer has campus-wide
 * analytics access are compared, and each figure also needs that module's permission at the campus:
 * a campus admin without payroll access sees no payroll column, not a zero.
 */
@Injectable()
export class CampusComparisonService {
  constructor(private readonly prisma: PrismaService) {}

  /** Campuses (of those compared) where the viewer may see a metric campus-wide. */
  private allowed(access: AccessContext, campusIds: string[], permission: PermissionKey): string[] {
    return campusIds.filter((id) => access.hasAtCampus(permission, id) && !access.recordLimits(permission, [id])[id]);
  }

  async compare(viewer: Viewer, access: AccessContext, q: CampusComparisonQuery) {
    const organizationId = viewer.scope.organizationId;
    const campusIds = fullCampusIds(viewer.scope);
    const year = q.academicYearId
      ? await this.prisma.academicYear.findFirst({ where: { id: q.academicYearId, organizationId } })
      : ((await this.prisma.academicYear.findFirst({ where: { organizationId, isCurrent: true } })) ??
        (await this.prisma.academicYear.findFirst({ where: { organizationId }, orderBy: { startDate: 'desc' } })));
    if (!year) throw new NotFoundException(q.academicYearId ? 'Academic year not found.' : 'Set up an academic year first.');

    const today = await orgToday(this.prisma, organizationId);
    const yearStart = fromDateOnly(year.startDate);
    const yearEnd = fromDateOnly(year.endDate);
    const from = q.from ?? yearStart;
    const to = q.to ?? (today < yearEnd ? (today < yearStart ? yearStart : today) : yearEnd);
    if (from > to) throw new BadRequestException('The end date must be on or after the start date.');

    const campuses = campusIds.length
      ? await this.prisma.campus.findMany({ where: { organizationId, id: { in: campusIds } }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } })
      : [];
    const ids = campuses.map((c) => c.id);
    const allow = Object.fromEntries(METRICS.map((m) => [m, this.allowed(access, ids, METRIC_PERMISSIONS[m])])) as Record<keyof CampusMetrics, string[]>;
    const range = { gte: toDateOnly(from), lte: toDateOnly(to) };
    const inYear = { organizationId, academicYearId: year.id };
    const none = Promise.resolve([] as never[]);

    const [active, enrolled, left, applications, admitted, attendance, results, passed, vouchers, overdue, collected, employees, staffAtt, payroll] = await Promise.all([
      allow.enrollment.length
        ? this.prisma.student.groupBy({ by: ['campusId'], where: { organizationId, campusId: { in: allow.enrollment }, status: 'ACTIVE', deletedAt: null }, _count: { _all: true } })
        : none,
      allow.enrollment.length
        ? this.prisma.enrollment.findMany({ where: { ...inYear, campusId: { in: allow.enrollment } }, select: { campusId: true, studentId: true }, distinct: ['campusId', 'studentId'] })
        : none,
      allow.enrollment.length
        ? this.prisma.enrollment.findMany({
            where: { ...inYear, campusId: { in: allow.enrollment }, student: { status: { in: ['WITHDRAWN', 'TRANSFERRED_OUT'] } } },
            select: { campusId: true, studentId: true },
            distinct: ['campusId', 'studentId'],
          })
        : none,
      allow.admissions.length ? this.prisma.admissionApplication.groupBy({ by: ['campusId'], where: { ...inYear, campusId: { in: allow.admissions } }, _count: { _all: true } }) : none,
      allow.admissions.length
        ? this.prisma.admissionApplication.groupBy({ by: ['campusId'], where: { ...inYear, campusId: { in: allow.admissions }, status: 'ADMITTED' }, _count: { _all: true } })
        : none,
      allow.attendance.length
        ? this.prisma.studentAttendance.groupBy({ by: ['campusId', 'status'], where: { organizationId, campusId: { in: allow.attendance }, periodId: null, date: range }, _count: { _all: true } })
        : none,
      allow.academics.length
        ? this.prisma.examResult.groupBy({
            by: ['campusId'],
            where: { organizationId, campusId: { in: allow.academics }, exam: { academicYearId: year.id }, publication: { withdrawnAt: null } },
            _avg: { percentage: true },
            _count: { _all: true },
          })
        : none,
      allow.academics.length
        ? this.prisma.examResult.groupBy({
            by: ['campusId'],
            where: { organizationId, campusId: { in: allow.academics }, exam: { academicYearId: year.id }, publication: { withdrawnAt: null }, isPass: true },
            _count: { _all: true },
          })
        : none,
      allow.fees.length
        ? this.prisma.feeVoucher.groupBy({
            by: ['campusId'],
            where: { ...inYear, campusId: { in: allow.fees }, status: { not: 'CANCELLED' } },
            _sum: { netAmount: true, fineAmount: true, paidAmount: true },
          })
        : none,
      allow.fees.length
        ? this.prisma.feeVoucher.groupBy({
            by: ['campusId'],
            where: { ...inYear, campusId: { in: allow.fees }, status: { in: ['UNPAID', 'PARTIALLY_PAID'] }, dueDate: { lt: toDateOnly(today) } },
            _sum: { netAmount: true, fineAmount: true, paidAmount: true },
          })
        : none,
      allow.fees.length ? this.prisma.feePayment.groupBy({ by: ['campusId'], where: { organizationId, campusId: { in: allow.fees }, paidOn: range }, _sum: { amount: true } }) : none,
      allow.staff.length ? this.prisma.employee.groupBy({ by: ['campusId'], where: { organizationId, campusId: { in: allow.staff }, status: 'ACTIVE' }, _count: { _all: true } }) : none,
      allow.staffAttendance.length
        ? this.prisma.staffAttendance.groupBy({ by: ['campusId', 'status'], where: { organizationId, campusId: { in: allow.staffAttendance }, date: range }, _count: { _all: true } })
        : none,
      allow.payroll.length
        ? this.prisma.payrollRun.groupBy({
            by: ['campusId'],
            where: { organizationId, campusId: { in: allow.payroll }, status: { in: ['FINALIZED', 'PAID'] }, period: { gte: from.slice(0, 7), lte: to.slice(0, 7) } },
            _sum: { grossTotal: true, netTotal: true },
            _count: { _all: true },
          })
        : none,
    ]);

    const countBy = (rows: { campusId: string; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.campusId, r._count._all]));
    const distinctBy = (rows: { campusId: string }[]) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(r.campusId, (m.get(r.campusId) ?? 0) + 1);
      return m;
    };
    const statusCounts = <S extends string>(rows: { campusId: string; status: S; _count: { _all: number } }[]) => {
      const m = new Map<string, Partial<Record<S, number>>>();
      for (const r of rows) m.set(r.campusId, { ...m.get(r.campusId), [r.status]: r._count._all });
      return m;
    };
    const activeBy = countBy(active);
    const enrolledBy = distinctBy(enrolled);
    const leftBy = distinctBy(left);
    const appsBy = countBy(applications);
    const admittedBy = countBy(admitted);
    const attBy = statusCounts(attendance);
    const resultsBy = new Map(results.map((r) => [r.campusId, r]));
    const passedBy = countBy(passed);
    const vouchersBy = new Map(vouchers.map((v) => [v.campusId, v._sum]));
    const overdueBy = new Map(overdue.map((v) => [v.campusId, v._sum]));
    const collectedBy = new Map(collected.map((p) => [p.campusId, n(p._sum.amount)]));
    const employeesBy = countBy(employees);
    const staffBy = statusCounts(staffAtt);
    const payrollBy = new Map(payroll.map((p) => [p.campusId, p]));
    const balance = (s?: { netAmount: Prisma.Decimal | null; fineAmount: Prisma.Decimal | null; paidAmount: Prisma.Decimal | null }) =>
      s ? toCents(n(s.netAmount)) + toCents(n(s.fineAmount)) - toCents(n(s.paidAmount)) : 0;
    /** Staff on approved leave are neither present nor absent. */
    const staffRate = (c: Partial<Record<'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE', number>> = {}) => {
      const worked = (c.PRESENT ?? 0) + (c.LATE ?? 0) + 0.5 * (c.HALF_DAY ?? 0);
      const total = (c.PRESENT ?? 0) + (c.LATE ?? 0) + (c.HALF_DAY ?? 0) + (c.ABSENT ?? 0);
      return pctOf(worked, total);
    };
    const sumCounts = (c: Partial<Record<string, number>> = {}) => Object.values(c).reduce<number>((a, b) => a + (b ?? 0), 0);

    const rows = campuses.map((campus) => {
      const id = campus.id;
      const has = (m: keyof CampusMetrics) => allow[m].includes(id);
      const enrolledN = enrolledBy.get(id) ?? 0;
      const leftN = leftBy.get(id) ?? 0;
      const res = resultsBy.get(id);
      const v = vouchersBy.get(id);
      const billedCents = v ? toCents(n(v.netAmount)) + toCents(n(v.fineAmount)) : 0;
      const paidCents = v ? toCents(n(v.paidAmount)) : 0;
      const pay = payrollBy.get(id);
      const metrics: CampusMetrics = {
        enrollment: has('enrollment')
          ? { activeStudents: activeBy.get(id) ?? 0, enrolledThisYear: enrolledN, left: leftN, retention: enrolledN ? round1(100 - (100 * leftN) / enrolledN) : null }
          : null,
        admissions: has('admissions') ? { applications: appsBy.get(id) ?? 0, admitted: admittedBy.get(id) ?? 0, conversion: pctOf(admittedBy.get(id) ?? 0, appsBy.get(id) ?? 0) } : null,
        attendance: has('attendance') ? { rate: (() => { const r = attendanceRate(attBy.get(id) ?? {}); return r === null ? null : round1(r); })(), markedDays: sumCounts(attBy.get(id)) } : null,
        academics: has('academics')
          ? { results: res?._count._all ?? 0, average: res?._avg.percentage == null ? null : round1(n(res._avg.percentage)), passRate: pctOf(passedBy.get(id) ?? 0, res?._count._all ?? 0) }
          : null,
        fees: has('fees')
          ? {
              billed: fromCents(billedCents),
              paid: fromCents(paidCents),
              collectionRate: pctOf(paidCents, billedCents),
              outstanding: fromCents(billedCents - paidCents),
              overdue: fromCents(balance(overdueBy.get(id))),
              collectedInRange: money(collectedBy.get(id) ?? 0),
            }
          : null,
        staff: has('staff') ? { activeEmployees: employeesBy.get(id) ?? 0 } : null,
        staffAttendance: has('staffAttendance') ? { rate: staffRate(staffBy.get(id)), markedDays: sumCounts(staffBy.get(id)) } : null,
        payroll: has('payroll') ? { runs: pay?._count._all ?? 0, gross: money(n(pay?._sum.grossTotal)), net: money(n(pay?._sum.netTotal)) } : null,
      };
      return { campus, ...metrics };
    });

    return {
      academicYear: { id: year.id, name: year.name, startDate: yearStart, endDate: yearEnd },
      from,
      to,
      today,
      /** Metrics the viewer may see for at least one compared campus (columns to show). */
      available: Object.fromEntries(METRICS.map((m) => [m, allow[m].length > 0])) as Record<keyof CampusMetrics, boolean>,
      campuses: rows,
    };
  }
}
