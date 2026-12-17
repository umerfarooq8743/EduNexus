import { Injectable } from '@nestjs/common';
import { type PermissionKey, attendanceRate } from '@school/shared';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { RecordScopeService, fullCampusIds } from '../access/record-scope.js';
import { orgToday } from '../finance/finance.helpers.js';

const OPEN_APPLICATIONS = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'WAITLISTED'] as const;
const sectionLabel = (s: { name: string; schoolClass: { name: string } }) => `${s.schoolClass.name} – ${s.name}`;

/**
 * "Today" widgets for the role-aware dashboard. Each widget is computed only when the user holds its
 * permission, within the campus selected in the switcher; campus-wide totals need campus-wide access,
 * while teachers get their own sections instead. Everything comes from live records.
 */
@Injectable()
export class DashboardTodayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: RecordScopeService,
  ) {}

  async today(access: AccessContext, user: AuthenticatedUser, requestedCampus: string | undefined) {
    const scopeFor = (p: PermissionKey) => access.resolveScope(p, requestedCampus);
    const organizationId = user.organizationId;
    if (!organizationId) return { today: null, attendance: null, admissions: null, staff: null, leave: null, payroll: null, exams: null };
    const todayIso = await orgToday(this.prisma, organizationId);
    const today = toDateOnly(todayIso);

    const [attendance, admissions, staff, leave, payroll, exams] = await Promise.all([
      this.attendance(scopeFor('student_attendance:view'), user.id, today),
      this.admissions(scopeFor('admissions:view')),
      this.staff(scopeFor('staff_attendance:view'), today),
      this.leave(scopeFor('leave:approve')),
      this.payroll(scopeFor('payroll:view')),
      this.exams(scopeFor('exams:view'), today),
    ]);
    return { today: todayIso, attendance, admissions, staff, leave, payroll, exams };
  }

  /** Campus-wide: how many sections have marked today, and the rate so far. Teachers: their sections. */
  private async attendance(scope: ReturnType<AccessContext['resolveScope']>, userId: string, today: Date) {
    if (!scope) return null;
    const full = fullCampusIds(scope);
    const rs = await this.records.resolve({ scope, userId });
    const campus = full.length
      ? await (async () => {
          const [statuses, marked, sections] = await Promise.all([
            this.prisma.studentAttendance.groupBy({ by: ['status'], where: { campusId: { in: full }, date: today, periodId: null }, _count: { _all: true } }),
            this.prisma.studentAttendance.findMany({ where: { campusId: { in: full }, date: today, periodId: null }, select: { sectionId: true }, distinct: ['sectionId'] }),
            this.prisma.section.count({ where: { campusId: { in: full }, isActive: true, enrollments: { some: { status: 'ACTIVE' } } } }),
          ]);
          const counts = Object.fromEntries(statuses.map((s) => [s.status, s._count._all]));
          const rate = attendanceRate(counts);
          return {
            marked: statuses.reduce((a, s) => a + s._count._all, 0),
            absent: counts.ABSENT ?? 0,
            rate: rate === null ? null : Math.round(rate * 10) / 10,
            sectionsMarked: marked.length,
            sectionsTotal: sections,
          };
        })()
      : null;
    const mySections = rs.sectionIds.length
      ? await (async () => {
          const [sections, marked] = await Promise.all([
            this.prisma.section.findMany({
              where: { id: { in: [...rs.sectionIds] }, isActive: true },
              select: { id: true, name: true, schoolClass: { select: { name: true } }, _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } } },
            }),
            this.prisma.studentAttendance.groupBy({ by: ['sectionId'], where: { sectionId: { in: [...rs.sectionIds] }, date: today, periodId: null }, _count: { _all: true } }),
          ]);
          const markedBy = new Map(marked.map((m) => [m.sectionId, m._count._all]));
          return sections
            .map((s) => ({ id: s.id, name: sectionLabel(s), students: s._count.enrollments, marked: markedBy.get(s.id) ?? 0 }))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        })()
      : null;
    if (!campus && !mySections) return null;
    return { campus, mySections };
  }

  private async admissions(scope: ReturnType<AccessContext['resolveScope']>) {
    if (!scope) return null;
    const full = fullCampusIds(scope);
    if (!full.length) return null;
    const rows = await this.prisma.admissionApplication.groupBy({ by: ['status'], where: { campusId: { in: full }, status: { in: [...OPEN_APPLICATIONS] } }, _count: { _all: true } });
    const c = Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<(typeof OPEN_APPLICATIONS)[number], number>>;
    return { submitted: c.SUBMITTED ?? 0, underReview: c.UNDER_REVIEW ?? 0, readyToAdmit: c.APPROVED ?? 0, waitlisted: c.WAITLISTED ?? 0 };
  }

  private async staff(scope: ReturnType<AccessContext['resolveScope']>, today: Date) {
    if (!scope) return null;
    const full = fullCampusIds(scope);
    if (!full.length) return null;
    const [employees, statuses] = await Promise.all([
      this.prisma.employee.count({ where: { campusId: { in: full }, status: 'ACTIVE', joinDate: { lte: today } } }),
      this.prisma.staffAttendance.groupBy({ by: ['status'], where: { campusId: { in: full }, date: today }, _count: { _all: true } }),
    ]);
    const c = Object.fromEntries(statuses.map((s) => [s.status, s._count._all])) as Partial<Record<'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE', number>>;
    return {
      employees,
      marked: statuses.reduce((a, s) => a + s._count._all, 0),
      present: (c.PRESENT ?? 0) + (c.LATE ?? 0) + (c.HALF_DAY ?? 0),
      absent: c.ABSENT ?? 0,
      onLeave: c.ON_LEAVE ?? 0,
    };
  }

  private async leave(scope: ReturnType<AccessContext['resolveScope']>) {
    if (!scope) return null;
    const full = fullCampusIds(scope);
    if (!full.length) return null;
    return { pending: await this.prisma.leaveRequest.count({ where: { campusId: { in: full }, status: 'PENDING' } }) };
  }

  /** The latest month with a finalized or paid payroll, and drafts still to finalize. */
  private async payroll(scope: ReturnType<AccessContext['resolveScope']>) {
    if (!scope) return null;
    const full = fullCampusIds(scope);
    if (!full.length) return null;
    const where = { campusId: { in: full } };
    const [latest, drafts] = await Promise.all([
      this.prisma.payrollRun.findFirst({ where: { ...where, status: { in: ['FINALIZED', 'PAID'] } }, orderBy: { period: 'desc' }, select: { period: true } }),
      this.prisma.payrollRun.count({ where: { ...where, status: 'DRAFT' } }),
    ]);
    if (!latest) return { latest: null, drafts };
    const sum = await this.prisma.payrollRun.aggregate({
      where: { ...where, status: { in: ['FINALIZED', 'PAID'] }, period: latest.period },
      _sum: { netTotal: true, grossTotal: true },
      _count: { _all: true },
    });
    const unpaid = await this.prisma.payrollRun.count({ where: { ...where, status: 'FINALIZED', period: latest.period } });
    return {
      latest: { period: latest.period, runs: sum._count._all, net: sum._sum.netTotal?.toNumber() ?? 0, gross: sum._sum.grossTotal?.toNumber() ?? 0, unpaid },
      drafts,
    };
  }

  /** Scheduled exams that haven't ended yet, soonest first. */
  private async exams(scope: ReturnType<AccessContext['resolveScope']>, today: Date) {
    if (!scope) return null;
    const rows = await this.prisma.exam.findMany({
      where: { campusId: { in: [...scope.campusIds] }, status: 'SCHEDULED', endDate: { gte: today } },
      select: { id: true, name: true, type: true, startDate: true, endDate: true, campus: { select: { name: true } } },
      orderBy: [{ startDate: 'asc' }, { name: 'asc' }],
      take: 5,
    });
    return rows.map((e) => ({ ...e, startDate: fromDateOnly(e.startDate), endDate: fromDateOnly(e.endDate) }));
  }
}
