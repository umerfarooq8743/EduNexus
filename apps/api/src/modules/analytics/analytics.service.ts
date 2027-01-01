import { Injectable } from '@nestjs/common';
import { RISK_LEVELS, aggregateStudents, assessRisk, attendanceRate, mean, stdDev, type RiskLevel, type SubjectResult } from '@school/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { addDays, fromDateOnly, toDateOnly } from '../../common/dates.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { orgToday } from '../finance/finance.helpers.js';

export interface AnalyticsFilter {
  campusId?: string;
  sectionId?: string;
}

type Counts = Partial<Record<'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY' | 'LEAVE' | 'EXCUSED', number>>;

/**
 * Explainable performance analytics from live data. Everything is computed on request from attendance,
 * published results and (only for viewers allowed to see fees) overdue vouchers, within the viewer's
 * record scope: teachers see only their sections.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recordScope: RecordScopeService,
  ) {}

  private async students(rs: RecordScope, f: AnalyticsFilter, yearId: string) {
    const where: Prisma.StudentWhereInput = {
      AND: [
        RecordScopeService.studentWhere(rs),
        { status: 'ACTIVE' },
        f.campusId ? { campusId: f.campusId } : {},
        { enrollments: { some: { status: 'ACTIVE', academicYearId: yearId, ...(f.sectionId ? { sectionId: f.sectionId } : {}) } } },
      ],
    };
    const rows = await this.prisma.student.findMany({
      where,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        admissionNumber: true,
        campusId: true,
        enrollments: {
          where: { status: 'ACTIVE', academicYearId: yearId },
          select: { sectionId: true, section: { select: { id: true, name: true, campusId: true, schoolClass: { select: { name: true, gradeLevel: true } } } } },
          take: 1,
        },
      },
    });
    // Teachers: only students whose current section is one of theirs (or in a full-scope campus).
    return rows
      .map((r) => ({ ...r, section: r.enrollments[0]?.section ?? null }))
      .filter((r) => r.section && RecordScopeService.canAccessSection(rs, r.section));
  }

  /** Risk assessment for every visible student, highest risk first. */
  async assess(viewer: Viewer, access: AccessContext, f: AnalyticsFilter) {
    const rs = await this.recordScope.resolve(viewer);
    return this.assessIn(rs, (campusId) => access.hasAtCampus('fees:view', campusId), f);
  }

  /**
   * The assessment within a resolved record scope. `feesVisible` decides per campus whether the overdue-fee
   * factor is looked up at all; stored history passes "never", so its risk counts don't depend on fees.
   */
  async assessIn(rs: RecordScope, feesVisible: (campusId: string) => boolean, f: AnalyticsFilter) {
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId: rs.organizationId, isCurrent: true }, select: { id: true, name: true } });
    if (!year) return { year: null, students: [] as ReturnType<AnalyticsService['row']>[] };
    const students = await this.students(rs, f, year.id);
    const ids = students.map((s) => s.id);
    if (ids.length === 0) return { year, students: [] };

    const today = await orgToday(this.prisma, rs.organizationId);
    const d30 = addDays(today, -30);
    const d60 = addDays(today, -60);
    const att = await this.prisma.studentAttendance.groupBy({
      by: ['studentId', 'status'],
      where: { studentId: { in: ids }, periodId: null, date: { gt: toDateOnly(d60), lte: toDateOnly(today) } },
      _count: { _all: true },
    });
    const recentAtt = await this.prisma.studentAttendance.groupBy({
      by: ['studentId', 'status'],
      where: { studentId: { in: ids }, periodId: null, date: { gt: toDateOnly(d30), lte: toDateOnly(today) } },
      _count: { _all: true },
    });
    const bucket = (rows: typeof att) => {
      const m = new Map<string, Counts>();
      for (const r of rows) m.set(r.studentId, { ...(m.get(r.studentId) ?? {}), [r.status]: r._count._all });
      return m;
    };
    const all60 = bucket(att);
    const last30 = bucket(recentAtt);
    const prev30 = new Map<string, Counts>();
    for (const [id, c] of all60) {
      const r = last30.get(id) ?? {};
      const diff: Counts = {};
      for (const k of Object.keys(c) as (keyof Counts)[]) diff[k] = (c[k] ?? 0) - (r[k] ?? 0);
      prev30.set(id, diff);
    }
    const marked = (c: Counts | undefined) => Object.values(c ?? {}).reduce((a, b) => a + (b ?? 0), 0);

    const results = await this.prisma.examResult.findMany({
      where: { studentId: { in: ids }, publication: { withdrawnAt: null }, exam: { academicYearId: year.id } },
      select: { studentId: true, examId: true, sectionId: true, percentage: true, isPass: true, subjects: true, publication: { select: { publishedAt: true } }, exam: { select: { name: true } } },
      orderBy: { publication: { publishedAt: 'asc' } },
    });
    // Section statistics per exam, from every published result of that section (not just visible students).
    const examSections = [...new Set(results.map((r) => `${r.examId}|${r.sectionId}`))];
    const sectionStats = new Map<string, { mean: number | null; std: number | null }>();
    if (examSections.length) {
      const peers = await this.prisma.examResult.findMany({
        where: { OR: examSections.map((k) => ({ examId: k.split('|')[0]!, sectionId: k.split('|')[1]! })), publication: { withdrawnAt: null } },
        select: { examId: true, sectionId: true, percentage: true },
      });
      for (const k of examSections) {
        const xs = peers.filter((p) => `${p.examId}|${p.sectionId}` === k).map((p) => Number(p.percentage));
        sectionStats.set(k, { mean: mean(xs), std: stdDev(xs) });
      }
    }
    const byStudent = new Map<string, typeof results>();
    for (const r of results) byStudent.set(r.studentId, [...(byStudent.get(r.studentId) ?? []), r]);

    // Fees only for campuses where the viewer may see them (data minimisation).
    const feeCampuses = new Set(students.map((s) => s.campusId).filter((c) => feesVisible(c)));
    const overdue = new Map<string, number>();
    if (feeCampuses.size) {
      const vouchers = await this.prisma.feeVoucher.findMany({
        where: { studentId: { in: students.filter((s) => feeCampuses.has(s.campusId)).map((s) => s.id) }, status: { in: ['UNPAID', 'PARTIALLY_PAID'] }, dueDate: { lt: toDateOnly(today) } },
        select: { studentId: true, dueDate: true },
        orderBy: { dueDate: 'asc' },
      });
      for (const v of vouchers) {
        if (overdue.has(v.studentId)) continue;
        overdue.set(v.studentId, Math.round((Date.parse(today) - Date.parse(fromDateOnly(v.dueDate))) / 86_400_000));
      }
    }

    return { year, students: students.map((s) => this.row(s, all60, last30, prev30, marked, byStudent, sectionStats, feeCampuses, overdue)) };
  }

  private row(
    s: Awaited<ReturnType<AnalyticsService['students']>>[number],
    all60: Map<string, Counts>,
    last30: Map<string, Counts>,
    prev30: Map<string, Counts>,
    marked: (c: Counts | undefined) => number,
    byStudent: Map<string, { examId: string; sectionId: string; percentage: Prisma.Decimal; isPass: boolean; subjects: Prisma.JsonValue; exam: { name: string } }[]>,
    sectionStats: Map<string, { mean: number | null; std: number | null }>,
    feeCampuses: Set<string>,
    overdue: Map<string, number>,
  ) {
    const history = byStudent.get(s.id) ?? [];
    const latest = history.at(-1);
    const stats = latest ? sectionStats.get(`${latest.examId}|${latest.sectionId}`) : undefined;
    const recent = last30.get(s.id);
    const previous = prev30.get(s.id);
    const attendance = attendanceRate(all60.get(s.id) ?? {});
    const failedSubjects = latest ? ((latest.subjects as unknown as SubjectResult[]) ?? []).filter((x) => !x.isPass).map((x) => x.subjectName) : [];
    const risk = assessRisk({
      attendance,
      attendanceRecent: marked(recent) >= 5 ? attendanceRate(recent ?? {}) : null,
      attendancePrevious: marked(previous) >= 5 ? attendanceRate(previous ?? {}) : null,
      latestPercent: latest ? Number(latest.percentage) : null,
      latestPassed: latest ? latest.isPass : null,
      failedSubjects,
      sectionMean: stats?.mean ?? null,
      sectionStd: stats?.std ?? null,
      history: history.map((h) => Number(h.percentage)),
      feeOverdueDays: feeCampuses.has(s.campusId) ? (overdue.get(s.id) ?? null) : undefined,
    });
    return {
      id: s.id,
      student: { id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), admissionNumber: s.admissionNumber },
      section: { id: s.section!.id, name: `${s.section!.schoolClass.name} – ${s.section!.name}`, gradeLevel: s.section!.schoolClass.gradeLevel },
      campusId: s.campusId,
      attendance: attendance === null ? null : Math.round(attendance * 10) / 10,
      latest: latest ? { exam: latest.exam.name, percentage: Number(latest.percentage), passed: latest.isPass } : null,
      ...risk,
    };
  }

  /** Students matching the level and search, highest score first (the at-risk list and its export). */
  static rank<T extends { level: RiskLevel; score: number; student: { name: string; admissionNumber: string } }>(students: T[], f: { level?: RiskLevel; search?: string }): T[] {
    const term = f.search?.trim().toLowerCase();
    return students
      .filter((s) => (!f.level || s.level === f.level) && (!term || s.student.name.toLowerCase().includes(term) || s.student.admissionNumber.toLowerCase().includes(term)))
      .sort((a, b) => b.score - a.score || a.student.name.localeCompare(b.student.name));
  }

  async atRisk(viewer: Viewer, access: AccessContext, f: AnalyticsFilter & { level?: RiskLevel; search?: string; page: number; pageSize: number }) {
    const { year, students } = await this.assess(viewer, access, f);
    const summary = Object.fromEntries(RISK_LEVELS.map((l) => [l, students.filter((s) => s.level === l).length])) as Record<RiskLevel, number>;
    const filtered = AnalyticsService.rank(students, f);
    const start = (f.page - 1) * f.pageSize;
    return {
      year,
      summary: { ...summary, total: students.length, insufficientData: students.filter((s) => s.insufficientData).length },
      items: filtered.slice(start, start + f.pageSize),
      total: filtered.length,
      page: f.page,
      pageSize: f.pageSize,
      pageCount: Math.max(1, Math.ceil(filtered.length / f.pageSize)),
    };
  }

  /** Section comparison and subject difficulty from the same live data. */
  async overview(viewer: Viewer, access: AccessContext, f: AnalyticsFilter) {
    const { year, students } = await this.assess(viewer, access, f);
    const sections = new Map<string, typeof students>();
    for (const s of students) sections.set(s.section.id, [...(sections.get(s.section.id) ?? []), s]);
    const sectionRows = [...sections.values()]
      .map((list) => {
        const { students: count, averageScore, passRate, attendance, highRisk, needsAttention } = aggregateStudents(list);
        return { section: list[0]!.section, students: count, averageScore, passRate, attendance, highRisk, needsAttention };
      })
      .sort((a, b) => a.section.gradeLevel - b.section.gradeLevel || a.section.name.localeCompare(b.section.name));

    // Subject difficulty from the latest published result of each visible student.
    const ids = students.map((s) => s.student.id);
    const subjects = new Map<string, { name: string; percents: number[]; passed: number }>();
    if (ids.length && year) {
      const latest = await this.prisma.examResult.findMany({
        where: { studentId: { in: ids }, publication: { withdrawnAt: null }, exam: { academicYearId: year.id } },
        select: { studentId: true, subjects: true },
        orderBy: { publication: { publishedAt: 'desc' } },
        distinct: ['studentId'],
      });
      for (const r of latest) {
        for (const sub of (r.subjects as unknown as SubjectResult[]) ?? []) {
          if (sub.isAbsent) continue;
          const e = subjects.get(sub.subjectCode) ?? { name: sub.subjectName, percents: [], passed: 0 };
          e.percents.push(sub.percentage);
          if (sub.isPass) e.passed++;
          subjects.set(sub.subjectCode, e);
        }
      }
    }
    const subjectRows = [...subjects.entries()]
      .map(([code, e]) => ({ code, name: e.name, students: e.percents.length, averageScore: Math.round(mean(e.percents)! * 10) / 10, passRate: Math.round((1000 * e.passed) / e.percents.length) / 10 }))
      .sort((a, b) => a.averageScore - b.averageScore);

    const levels = Object.fromEntries(RISK_LEVELS.map((l) => [l, students.filter((s) => s.level === l).length])) as Record<RiskLevel, number>;
    const factorCounts = new Map<string, number>();
    for (const s of students) for (const fct of s.factors) factorCounts.set(fct.label, (factorCounts.get(fct.label) ?? 0) + 1);
    return {
      year,
      students: students.length,
      levels,
      topFactors: [...factorCounts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      sections: sectionRows,
      subjects: subjectRows,
    };
  }
}
