import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ATTENDANCE_STATUSES,
  summarizeAttendance,
  type AttendanceCounts,
  type AttendanceStatus,
} from '@school/shared';
import type {
  AttendanceDefaultersQuery,
  AttendanceRangeQuery,
  CorrectionDecisionInput,
  CorrectionListQuery,
  CorrectionRequestInput,
  MarkAttendanceInput,
} from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { fromDateOnly, toDateOnly, todayIn, weekdayOf } from '../../common/dates.js';
import { pageArgs, paginated } from '../../common/pagination.js';
import type { AccessContext } from '../access/access-context.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

const SECTION_SELECT = {
  id: true,
  campusId: true,
  classId: true,
  name: true,
  capacity: true,
  schoolClass: { select: { id: true, name: true, gradeLevel: true } },
  campus: { select: { id: true, name: true } },
  shift: { select: { name: true, workingDays: true } },
} as const satisfies Prisma.SectionSelect;

/** Enrollments that placed a student in the section on `date` (history-aware). */
function enrolledOn(sectionId: string, date: string): Prisma.EnrollmentWhereInput {
  const d = toDateOnly(date);
  return {
    sectionId,
    startDate: { lte: d },
    OR: [{ status: 'ACTIVE', endDate: null }, { endDate: { gt: d } }],
  };
}

function countsOf(rows: { status: AttendanceStatus; _count: { _all: number } }[]): AttendanceCounts {
  const out: AttendanceCounts = {};
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + r._count._all;
  return out;
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly records: RecordScopeService,
    private readonly events: NotificationEvents,
  ) {}

  private async orgToday(organizationId: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    return todayIn(org?.timezone);
  }

  private async accessibleSection(rs: RecordScope, sectionId: string) {
    const section = await this.prisma.section.findFirst({
      where: { AND: [{ id: sectionId }, RecordScopeService.sectionWhere(rs)] },
      select: SECTION_SELECT,
    });
    if (!section) throw new NotFoundException('Section not found.');
    return section;
  }

  private async holidayOn(tx: Tx, organizationId: string, campusId: string, date: string) {
    const d = toDateOnly(date);
    return tx.holiday.findFirst({
      where: {
        organizationId,
        isActive: true,
        startDate: { lte: d },
        endDate: { gte: d },
        OR: [{ campusId: null }, { campusId }],
      },
      select: { id: true, name: true, type: true },
    });
  }

  /** Daily register for a section: roster on that date with any marks already recorded. */
  async register(viewer: Viewer, access: AccessContext, sectionId: string, date: string) {
    const rs = await this.records.resolve(viewer);
    const section = await this.accessibleSection(rs, sectionId);
    const [today, holiday, enrollments, marks] = await Promise.all([
      this.orgToday(rs.organizationId),
      this.holidayOn(this.prisma, rs.organizationId, section.campusId, date),
      this.prisma.enrollment.findMany({
        where: enrolledOn(sectionId, date),
        select: {
          id: true,
          rollNumber: true,
          student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true, photoUrl: true, gender: true } },
        },
        orderBy: [{ rollNumber: 'asc' }, { student: { firstName: 'asc' } }],
      }),
      this.prisma.studentAttendance.findMany({
        where: { sectionId, date: toDateOnly(date), periodId: null },
        select: {
          id: true,
          studentId: true,
          status: true,
          remarks: true,
          markedAt: true,
          updatedAt: true,
          markedBy: { select: { firstName: true, lastName: true } },
          corrections: { where: { status: 'PENDING' }, select: { id: true, requestedStatus: true } },
        },
      }),
    ]);
    const byStudent = new Map(marks.map((m) => [m.studentId, m]));
    const workingDays = section.shift?.workingDays;
    const isWorkingDay = !workingDays?.length || workingDays.includes(weekdayOf(date));
    const canEditPast = access.hasAtCampus('student_attendance:edit', section.campusId);
    const counts: AttendanceCounts = {};
    for (const m of marks) counts[m.status] = (counts[m.status] ?? 0) + 1;
    return {
      date,
      today,
      section,
      holiday,
      isWorkingDay,
      isFuture: date > today,
      isMarked: marks.length > 0,
      /** Existing marks can be changed today, or later only with the edit permission. */
      canEdit: date === today || canEditPast,
      summary: { counts, ...summarizeAttendance(counts), enrolled: enrollments.length, marked: marks.length },
      students: enrollments.map((e) => ({
        enrollmentId: e.id,
        rollNumber: e.rollNumber,
        ...e.student,
        attendance: byStudent.get(e.student.id) ?? null,
      })),
    };
  }

  /** Mark or update daily attendance for a section (upsert per student, one transaction). */
  async mark(viewer: Viewer, access: AccessContext, sectionId: string, input: MarkAttendanceInput) {
    const rs = await this.records.resolve(viewer);
    const section = await this.accessibleSection(rs, sectionId);
    const today = await this.orgToday(rs.organizationId);
    if (input.date > today) throw new BadRequestException('Attendance cannot be marked for a future date.');
    const date = toDateOnly(input.date);

    let newlyAbsent: string[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const holiday = await this.holidayOn(tx, rs.organizationId, section.campusId, input.date);
      if (holiday) throw new BadRequestException(`${input.date} is a holiday (${holiday.name}).`);
      const enrollments = await tx.enrollment.findMany({
        where: enrolledOn(sectionId, input.date),
        select: { id: true, studentId: true },
      });
      const enrollmentOf = new Map(enrollments.map((e) => [e.studentId, e.id]));
      const unknown = input.records.filter((r) => !enrollmentOf.has(r.studentId));
      if (unknown.length) {
        throw new BadRequestException(`${unknown.length} student(s) were not enrolled in this section on ${input.date}.`);
      }
      const existing = await tx.studentAttendance.findMany({
        where: { sectionId, date, periodId: null, studentId: { in: input.records.map((r) => r.studentId) } },
        select: { id: true, studentId: true, status: true, remarks: true },
      });
      const existingOf = new Map(existing.map((e) => [e.studentId, e]));
      const changes = input.records.filter((r) => {
        const e = existingOf.get(r.studentId);
        return e && (e.status !== r.status || (e.remarks ?? null) !== (r.remarks ?? null));
      });
      if (changes.length && input.date !== today && !access.hasAtCampus('student_attendance:edit', section.campusId)) {
        throw new ForbiddenException('Attendance for past days can only be changed through a correction request.');
      }

      let created = 0;
      for (const r of input.records) {
        const e = existingOf.get(r.studentId);
        if (!e) {
          await tx.studentAttendance.create({
            data: {
              organizationId: rs.organizationId,
              campusId: section.campusId,
              sectionId,
              studentId: r.studentId,
              enrollmentId: enrollmentOf.get(r.studentId)!,
              date,
              status: r.status,
              remarks: r.remarks,
              markedById: viewer.userId,
            },
          });
          created++;
        }
      }
      for (const r of changes) {
        await tx.studentAttendance.update({
          where: { id: existingOf.get(r.studentId)!.id },
          data: { status: r.status, remarks: r.remarks, markedById: viewer.userId },
        });
      }
      const counts: AttendanceCounts = {};
      for (const r of input.records) counts[r.status] = (counts[r.status] ?? 0) + 1;
      newlyAbsent = input.records.filter((r) => r.status === 'ABSENT' && existingOf.get(r.studentId)?.status !== 'ABSENT').map((r) => r.studentId);
      await this.audit.record(
        {
          action: 'ATTENDANCE_MARKED',
          module: 'student_attendance',
          entityType: 'StudentAttendance',
          entityId: sectionId,
          campusId: section.campusId,
          summary: `Attendance for ${section.schoolClass.name} ${section.name} on ${input.date}: ${ATTENDANCE_STATUSES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s.toLowerCase().replace('_', ' ')}`).join(', ')}`,
          after: { date: input.date, created, updated: changes.length, counts },
        },
        tx,
      );
      return { date: input.date, created, updated: changes.length, unchanged: input.records.length - created - changes.length };
    });
    if (newlyAbsent.length) {
      this.events.fire('Absence', () => this.events.studentsAbsent(rs.organizationId, section.campusId, sectionId, input.date, newlyAbsent));
    }
    return result;
  }

  /** Day overview across visible sections: marked or pending, with status counts. */
  async overview(viewer: Viewer, date: string) {
    const rs = await this.records.resolve(viewer);
    const sections = await this.prisma.section.findMany({
      where: { AND: [RecordScopeService.sectionWhere(rs), { isActive: true }] },
      select: {
        id: true,
        name: true,
        campusId: true,
        schoolClass: { select: { name: true, gradeLevel: true } },
        campus: { select: { name: true, code: true } },
      },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
    });
    const ids = sections.map((s) => s.id);
    const [grouped, enrolled] = await Promise.all([
      this.prisma.studentAttendance.groupBy({
        by: ['sectionId', 'status'],
        where: { sectionId: { in: ids }, date: toDateOnly(date), periodId: null },
        _count: { _all: true },
      }),
      this.prisma.enrollment.groupBy({
        by: ['sectionId'],
        where: { sectionId: { in: ids }, status: 'ACTIVE' },
        _count: { _all: true },
      }),
    ]);
    const enrolledOf = new Map(enrolled.map((e) => [e.sectionId, e._count._all]));
    const totals: AttendanceCounts = {};
    const rows = sections.map((s) => {
      const counts = countsOf(grouped.filter((g) => g.sectionId === s.id));
      for (const [k, v] of Object.entries(counts)) totals[k as AttendanceStatus] = (totals[k as AttendanceStatus] ?? 0) + (v ?? 0);
      const marked = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
      return {
        sectionId: s.id,
        sectionName: s.name,
        className: s.schoolClass.name,
        campusName: s.campus.name,
        enrolled: enrolledOf.get(s.id) ?? 0,
        marked,
        counts,
        percentage: summarizeAttendance(counts).percentage,
      };
    });
    return {
      date,
      sections: rows,
      totals: { counts: totals, ...summarizeAttendance(totals) },
      markedSections: rows.filter((r) => r.marked > 0).length,
      pendingSections: rows.filter((r) => r.marked === 0 && r.enrolled > 0).length,
    };
  }

  /** Monthly-style register: per student, a status for each recorded date plus totals. */
  async sectionReport(viewer: Viewer, sectionId: string, q: AttendanceRangeQuery) {
    const rs = await this.records.resolve(viewer);
    const section = await this.accessibleSection(rs, sectionId);
    const from = toDateOnly(q.from);
    const to = toDateOnly(q.to);
    const [rows, enrollments] = await Promise.all([
      this.prisma.studentAttendance.findMany({
        where: { sectionId, periodId: null, date: { gte: from, lte: to } },
        select: { studentId: true, date: true, status: true },
        orderBy: { date: 'asc' },
      }),
      this.prisma.enrollment.findMany({
        where: { sectionId, startDate: { lte: to }, OR: [{ endDate: null }, { endDate: { gte: from } }] },
        select: {
          rollNumber: true,
          status: true,
          student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
        },
        orderBy: [{ rollNumber: 'asc' }],
      }),
    ]);
    const days = [...new Set(rows.map((r) => fromDateOnly(r.date)))];
    const students = enrollments.map((e) => {
      const mine = rows.filter((r) => r.studentId === e.student.id);
      const counts: AttendanceCounts = {};
      const byDate: Record<string, AttendanceStatus> = {};
      for (const r of mine) {
        counts[r.status] = (counts[r.status] ?? 0) + 1;
        byDate[fromDateOnly(r.date)] = r.status;
      }
      return { ...e.student, rollNumber: e.rollNumber, enrollmentStatus: e.status, records: byDate, counts, ...summarizeAttendance(counts) };
    });
    return { section, from: q.from, to: q.to, days, students };
  }

  /** Attendance history and summary of one student. */
  async student(viewer: Viewer, studentId: string, q: AttendanceRangeQuery) {
    const rs = await this.records.resolve(viewer);
    const student = await this.prisma.student.findFirst({
      where: { AND: [{ id: studentId }, RecordScopeService.studentWhere(rs)] },
      select: { id: true, firstName: true, lastName: true, admissionNumber: true },
    });
    if (!student) throw new NotFoundException('Student not found.');
    const rows = await this.prisma.studentAttendance.findMany({
      where: { studentId, periodId: null, date: { gte: toDateOnly(q.from), lte: toDateOnly(q.to) } },
      select: {
        id: true,
        date: true,
        status: true,
        remarks: true,
        section: { select: { name: true, schoolClass: { select: { name: true } } } },
        corrections: { where: { status: 'PENDING' }, select: { id: true } },
      },
      orderBy: { date: 'desc' },
    });
    const counts: AttendanceCounts = {};
    const months: Record<string, AttendanceCounts> = {};
    for (const r of rows) {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      const m = fromDateOnly(r.date).slice(0, 7);
      months[m] ??= {};
      months[m][r.status] = (months[m][r.status] ?? 0) + 1;
    }
    return {
      student,
      from: q.from,
      to: q.to,
      summary: { counts, ...summarizeAttendance(counts) },
      monthly: Object.entries(months)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, c]) => ({ month, counts: c, ...summarizeAttendance(c) })),
      records: rows.map((r) => ({ ...r, date: fromDateOnly(r.date), pendingCorrection: r.corrections.length > 0 })),
    };
  }

  /** Students whose attendance percentage in the range is below the threshold. */
  async defaulters(viewer: Viewer, q: AttendanceDefaultersQuery) {
    const rs = await this.records.resolve(viewer);
    const settings = await this.prisma.schoolSettings.findUnique({
      where: { organizationId: rs.organizationId },
      select: { lowAttendanceThreshold: true },
    });
    const threshold = q.threshold ?? Number(settings?.lowAttendanceThreshold ?? 75);
    const where: Prisma.StudentAttendanceWhereInput = {
      AND: [
        RecordScopeService.attendanceWhere(rs),
        { periodId: null, date: { gte: toDateOnly(q.from), lte: toDateOnly(q.to) } },
        q.campusId ? { campusId: q.campusId } : {},
        q.sectionId ? { sectionId: q.sectionId } : {},
        q.classId ? { section: { classId: q.classId } } : {},
      ],
    };
    const grouped = await this.prisma.studentAttendance.groupBy({ by: ['studentId', 'status'], where, _count: { _all: true } });
    const byStudent = new Map<string, AttendanceCounts>();
    for (const g of grouped) {
      const c = byStudent.get(g.studentId) ?? {};
      c[g.status] = g._count._all;
      byStudent.set(g.studentId, c);
    }
    const flagged = [...byStudent.entries()]
      .map(([studentId, counts]) => ({ studentId, counts, ...summarizeAttendance(counts) }))
      .filter((s) => s.percentage !== null && s.percentage < threshold)
      .sort((a, b) => (a.percentage ?? 0) - (b.percentage ?? 0));
    const students = await this.prisma.student.findMany({
      where: { id: { in: flagged.map((f) => f.studentId) } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        admissionNumber: true,
        status: true,
        campus: { select: { name: true } },
        enrollments: {
          where: { status: 'ACTIVE' },
          take: 1,
          select: { section: { select: { id: true, name: true } }, schoolClass: { select: { name: true } } },
        },
        guardians: { where: { isPrimary: true }, take: 1, select: { guardian: { select: { firstName: true, lastName: true, phone: true } } } },
      },
    });
    const info = new Map(students.map((s) => [s.id, s]));
    return {
      threshold,
      from: q.from,
      to: q.to,
      items: flagged.map((f) => {
        const s = info.get(f.studentId)!;
        return {
          ...f,
          student: { id: s.id, firstName: s.firstName, lastName: s.lastName, admissionNumber: s.admissionNumber, status: s.status, campusName: s.campus.name },
          className: s.enrollments[0]?.schoolClass.name ?? null,
          sectionName: s.enrollments[0]?.section.name ?? null,
          guardian: s.guardians[0]?.guardian ?? null,
        };
      }),
    };
  }

  // ── Corrections (request → approve/reject, never self-approved) ───────────

  async requestCorrection(viewer: Viewer, input: CorrectionRequestInput) {
    const rs = await this.records.resolve(viewer);
    const record = await this.prisma.studentAttendance.findFirst({
      where: { AND: [{ id: input.attendanceId }, RecordScopeService.attendanceWhere(rs)] },
      select: { id: true, status: true, campusId: true, date: true, student: { select: { firstName: true, lastName: true } } },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');
    if (record.status === input.requestedStatus) throw new BadRequestException('The requested status is the same as the current one.');
    return this.prisma.$transaction(async (tx) => {
      const correction = await tx.attendanceCorrection.create({
        data: {
          organizationId: rs.organizationId,
          campusId: record.campusId,
          attendanceId: record.id,
          currentStatus: record.status,
          requestedStatus: input.requestedStatus,
          reason: input.reason,
          requestedById: viewer.userId,
        },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'student_attendance',
          entityType: 'AttendanceCorrection',
          entityId: correction.id,
          campusId: record.campusId,
          summary: `Correction requested for ${record.student.firstName} ${record.student.lastName} on ${fromDateOnly(record.date)}: ${record.status.toLowerCase()} → ${input.requestedStatus.toLowerCase()}`,
          after: correction,
        },
        tx,
      );
      return correction;
    });
  }

  async listCorrections(viewer: Viewer, q: CorrectionListQuery) {
    const rs = await this.records.resolve(viewer);
    const where: Prisma.AttendanceCorrectionWhereInput = {
      organizationId: rs.organizationId,
      attendance: RecordScopeService.attendanceWhere(rs),
      ...(q.status ? { status: q.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.attendanceCorrection.findMany({
        where,
        select: {
          id: true,
          status: true,
          currentStatus: true,
          requestedStatus: true,
          reason: true,
          reviewNote: true,
          createdAt: true,
          reviewedAt: true,
          requestedById: true,
          requestedBy: { select: { firstName: true, lastName: true } },
          reviewedBy: { select: { firstName: true, lastName: true } },
          attendance: {
            select: {
              date: true,
              student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
              section: { select: { name: true, schoolClass: { select: { name: true } } } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.attendanceCorrection.count({ where }),
    ]);
    return paginated(
      items.map((c) => ({ ...c, attendance: { ...c.attendance, date: fromDateOnly(c.attendance.date) } })),
      total,
      q,
    );
  }

  async decideCorrection(viewer: Viewer, access: AccessContext, id: string, input: CorrectionDecisionInput) {
    const rs = await this.records.resolve(viewer);
    const correction = await this.prisma.attendanceCorrection.findFirst({
      where: { id, organizationId: rs.organizationId, attendance: RecordScopeService.attendanceWhere(rs) },
      select: { id: true, status: true, campusId: true, attendanceId: true, requestedById: true, requestedStatus: true, currentStatus: true },
    });
    if (!correction) throw new NotFoundException('Correction request not found.');
    const required = input.approve ? 'student_attendance:approve' : 'student_attendance:reject';
    if (!access.hasAtCampus(required, correction.campusId)) {
      throw new ForbiddenException('You do not have permission to make this decision.');
    }
    if (correction.requestedById === viewer.userId) {
      throw new ForbiddenException('You cannot review your own correction request.');
    }
    return this.prisma.$transaction(async (tx) => {
      // Conditional update: only one reviewer can move a pending request (idempotent under races).
      const res = await tx.attendanceCorrection.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: input.approve ? 'APPROVED' : 'REJECTED',
          reviewedById: viewer.userId,
          reviewedAt: new Date(),
          reviewNote: input.note,
        },
      });
      if (res.count === 0) throw new ConflictException('This request has already been reviewed.');
      if (input.approve) {
        await tx.studentAttendance.update({
          where: { id: correction.attendanceId },
          data: { status: correction.requestedStatus, markedById: viewer.userId },
        });
      }
      await this.audit.record(
        {
          action: 'STATUS_CHANGED',
          module: 'student_attendance',
          entityType: 'AttendanceCorrection',
          entityId: id,
          campusId: correction.campusId,
          summary: `Attendance correction ${input.approve ? 'approved' : 'rejected'} (${correction.currentStatus.toLowerCase()} → ${correction.requestedStatus.toLowerCase()})`,
          before: { status: 'PENDING' },
          after: { status: input.approve ? 'APPROVED' : 'REJECTED', note: input.note },
        },
        tx,
      );
      return { id, status: input.approve ? 'APPROVED' : 'REJECTED' };
    });
  }
}
