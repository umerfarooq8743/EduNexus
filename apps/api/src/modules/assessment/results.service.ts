import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  competitionRanks,
  computeStudentResult,
  round2,
  summarizeAttendance,
  type AttendanceCounts,
  type GradeBandInput,
  type ResultMarkInput,
  type ResultPaperInput,
  type StudentResult,
  type SubjectResult,
} from '@school/shared';
import type { ReportCardsQuery, ResultsQuery, WithdrawResultsInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { fromDateOnly, present } from '../../common/dates.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { AssessmentAccess, rosterWhere, rosterWindow, type ExamSummary } from './assessment.helpers.js';

interface ComputedRow {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  rollNumber: number | null;
  classId: string;
  className: string;
  gradeLevel: number;
  sectionId: string;
  sectionName: string;
  result: StudentResult;
  sectionRank: number | null;
  classRank: number | null;
}

const PUBLICATION_SELECT = {
  id: true,
  publishedAt: true,
  withdrawnAt: true,
  withdrawReason: true,
  publishedBy: { select: { id: true, firstName: true, lastName: true } },
  withdrawnBy: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { results: true } },
} as const satisfies Prisma.ExamPublicationSelect;

@Injectable()
export class ResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  // ── Computation ────────────────────────────────────────────────────────────

  async scaleOf(gradingScaleId: string) {
    const scale = await this.prisma.gradingScale.findUniqueOrThrow({
      where: { id: gradingScaleId },
      select: { name: true, passingPercent: true, bands: { select: { grade: true, minPercent: true, maxPercent: true, gradePoint: true, isPassing: true, remark: true }, orderBy: { minPercent: 'desc' } } },
    });
    const bands: GradeBandInput[] = scale.bands.map((b) => ({
      grade: b.grade,
      minPercent: Number(b.minPercent),
      maxPercent: Number(b.maxPercent),
      gradePoint: b.gradePoint === null ? null : Number(b.gradePoint),
      isPassing: b.isPassing,
      remark: b.remark,
    }));
    return { name: scale.name, passingPercent: Number(scale.passingPercent), bands };
  }

  /** Compute every student's result live from approved (or current) marks. Sections can be limited for teachers. */
  private async compute(exam: ExamSummary, sectionFilter?: (sectionId: string) => boolean): Promise<{ rows: ComputedRow[]; scale: Awaited<ReturnType<ResultsService['scaleOf']>> }> {
    const scale = await this.scaleOf(exam.gradingScaleId);
    const papers = await this.prisma.examPaper.findMany({
      where: { examId: exam.id },
      select: { id: true, classId: true, maxMarks: true, passMarks: true, subject: { select: { name: true, code: true } } },
      orderBy: { subject: { name: 'asc' } },
    });
    const papersByClass = new Map<string, ResultPaperInput[]>();
    for (const p of papers) {
      const list = papersByClass.get(p.classId) ?? [];
      list.push({ paperId: p.id, subjectName: p.subject.name, subjectCode: p.subject.code, maxMarks: Number(p.maxMarks), passMarks: Number(p.passMarks) });
      papersByClass.set(p.classId, list);
    }
    const sections = await this.prisma.section.findMany({
      where: { campusId: exam.campusId, classId: { in: [...papersByClass.keys()] } },
      select: { id: true, name: true, classId: true, schoolClass: { select: { name: true, gradeLevel: true } } },
    });
    const enrollments = await this.prisma.enrollment.findMany({
      where: rosterWhere({ in: sections.map((s) => s.id) }, exam),
      select: { sectionId: true, rollNumber: true, startDate: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
      orderBy: { startDate: 'asc' },
    });
    // A student who moved sections during the exam window is placed in their latest section.
    const placement = new Map<string, (typeof enrollments)[number]>();
    for (const e of enrollments) placement.set(e.student.id, e);
    const marks = await this.prisma.mark.findMany({
      where: { paperId: { in: papers.map((p) => p.id) }, studentId: { in: [...placement.keys()] } },
      select: { paperId: true, studentId: true, marksObtained: true, isAbsent: true },
    });
    const marksByStudent = new Map<string, Map<string, ResultMarkInput>>();
    for (const m of marks) {
      const map = marksByStudent.get(m.studentId) ?? new Map<string, ResultMarkInput>();
      map.set(m.paperId, { marksObtained: m.marksObtained === null ? null : Number(m.marksObtained), isAbsent: m.isAbsent });
      marksByStudent.set(m.studentId, map);
    }
    const sectionById = new Map(sections.map((s) => [s.id, s]));
    const rows: ComputedRow[] = [];
    for (const e of placement.values()) {
      const section = sectionById.get(e.sectionId)!;
      const result = computeStudentResult(papersByClass.get(section.classId) ?? [], marksByStudent.get(e.student.id) ?? new Map(), scale);
      rows.push({
        student: e.student,
        rollNumber: e.rollNumber,
        classId: section.classId,
        className: section.schoolClass.name,
        gradeLevel: section.schoolClass.gradeLevel,
        sectionId: section.id,
        sectionName: section.name,
        result,
        sectionRank: null,
        classRank: null,
      });
    }
    // Ranks are computed over everyone (complete results only), then rows may be filtered for the viewer.
    const complete = rows.filter((r) => r.result.missingPaperIds.length === 0);
    const sectionRanks = new Map<string, Map<string, number>>();
    const classRanks = new Map<string, Map<string, number>>();
    for (const groupKey of new Set(complete.map((r) => r.sectionId))) {
      sectionRanks.set(groupKey, competitionRanks(complete.filter((r) => r.sectionId === groupKey).map((r) => ({ key: r.student.id, score: r.result.percentage }))));
    }
    for (const groupKey of new Set(complete.map((r) => r.classId))) {
      classRanks.set(groupKey, competitionRanks(complete.filter((r) => r.classId === groupKey).map((r) => ({ key: r.student.id, score: r.result.percentage }))));
    }
    for (const r of complete) {
      r.sectionRank = sectionRanks.get(r.sectionId)?.get(r.student.id) ?? null;
      r.classRank = classRanks.get(r.classId)?.get(r.student.id) ?? null;
    }
    rows.sort((a, b) => a.gradeLevel - b.gradeLevel || a.sectionName.localeCompare(b.sectionName) || (a.sectionRank ?? 1e9) - (b.sectionRank ?? 1e9) || a.student.firstName.localeCompare(b.student.firstName));
    return { rows: sectionFilter ? rows.filter((r) => sectionFilter(r.sectionId)) : rows, scale };
  }

  summarize(rows: { percentage: number; isPass: boolean; grade: string | null; subjects: Pick<SubjectResult, 'subjectCode' | 'subjectName' | 'percentage' | 'isPass'>[] }[]) {
    const count = rows.length;
    const passed = rows.filter((r) => r.isPass).length;
    const gradeDistribution: Record<string, number> = {};
    for (const r of rows) if (r.grade) gradeDistribution[r.grade] = (gradeDistribution[r.grade] ?? 0) + 1;
    const subjectTotals = new Map<string, { subjectName: string; sum: number; n: number; passed: number }>();
    for (const r of rows) {
      for (const s of r.subjects) {
        const t = subjectTotals.get(s.subjectCode) ?? { subjectName: s.subjectName, sum: 0, n: 0, passed: 0 };
        t.sum += s.percentage;
        t.n += 1;
        t.passed += s.isPass ? 1 : 0;
        subjectTotals.set(s.subjectCode, t);
      }
    }
    return {
      count,
      passed,
      failed: count - passed,
      passRate: count ? round2((passed / count) * 100) : null,
      averagePercentage: count ? round2(rows.reduce((a, r) => a + r.percentage, 0) / count) : null,
      highestPercentage: count ? Math.max(...rows.map((r) => r.percentage)) : null,
      gradeDistribution,
      subjects: [...subjectTotals.entries()]
        .map(([code, t]) => ({ subjectCode: code, subjectName: t.subjectName, averagePercentage: round2(t.sum / t.n), passRate: round2((t.passed / t.n) * 100) }))
        .sort((a, b) => a.subjectName.localeCompare(b.subjectName)),
    };
  }

  sectionVisible(rs: RecordScope, campusId: string) {
    const full = rs.fullCampusIds.includes(campusId);
    return (sectionId: string) => full || rs.sectionIds.includes(sectionId);
  }

  // ── Readiness, preview, publish, withdraw ──────────────────────────────────

  async readiness(viewer: Viewer, examId: string) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, examId);
    const papers = await this.prisma.examPaper.findMany({ where: { examId }, select: { id: true, classId: true } });
    const sections = await this.prisma.section.findMany({
      where: { campusId: exam.campusId, classId: { in: [...new Set(papers.map((p) => p.classId))] } },
      select: { id: true, classId: true, _count: { select: { enrollments: { where: rosterWindow(exam) } } } },
    });
    const sheets = await this.prisma.markSheet.findMany({ where: { paper: { examId } }, select: { paperId: true, sectionId: true, status: true } });
    const counts = { total: 0, notStarted: 0, draft: 0, submitted: 0, approved: 0 };
    for (const p of papers) {
      for (const s of sections.filter((x) => x.classId === p.classId && x._count.enrollments > 0)) {
        counts.total++;
        const status = sheets.find((x) => x.paperId === p.id && x.sectionId === s.id)?.status;
        if (!status) counts.notStarted++;
        else if (status === 'DRAFT') counts.draft++;
        else if (status === 'SUBMITTED') counts.submitted++;
        else counts.approved++;
      }
    }
    const publications = await this.prisma.examPublication.findMany({ where: { examId }, select: PUBLICATION_SELECT, orderBy: { publishedAt: 'desc' } });
    return {
      examStatus: exam.status,
      papers: papers.length,
      sheets: counts,
      ready: exam.status === 'SCHEDULED' && counts.total > 0 && counts.approved === counts.total,
      publications,
    };
  }

  /** Published snapshot if the exam is published, otherwise a live preview. Teachers see their sections only. */
  async results(viewer: Viewer, examId: string, q: ResultsQuery) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, examId);
    const visible = this.sectionVisible(rs, exam.campusId);
    const filter = (sectionId: string, classId: string) => visible(sectionId) && (!q.sectionId || q.sectionId === sectionId) && (!q.classId || q.classId === classId);
    const live = await this.prisma.examPublication.findFirst({ where: { examId, withdrawnAt: null }, select: PUBLICATION_SELECT });

    if (live) {
      const results = await this.prisma.examResult.findMany({
        where: { publicationId: live.id },
        select: {
          studentId: true,
          classId: true,
          sectionId: true,
          totalObtained: true,
          totalMax: true,
          percentage: true,
          grade: true,
          gradePoint: true,
          isPass: true,
          sectionRank: true,
          classRank: true,
          subjects: true,
          student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
          schoolClass: { select: { name: true, gradeLevel: true } },
          section: { select: { name: true } },
        },
        orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { section: { name: 'asc' } }, { sectionRank: { sort: 'asc', nulls: 'last' } }],
      });
      const items = results
        .filter((r) => filter(r.sectionId, r.classId))
        .map((r) => ({
          student: r.student,
          classId: r.classId,
          className: r.schoolClass.name,
          sectionId: r.sectionId,
          sectionName: r.section.name,
          totalObtained: Number(r.totalObtained),
          totalMax: Number(r.totalMax),
          percentage: Number(r.percentage),
          grade: r.grade,
          gradePoint: r.gradePoint === null ? null : Number(r.gradePoint),
          isPass: r.isPass,
          sectionRank: r.sectionRank,
          classRank: r.classRank,
          subjects: r.subjects as unknown as SubjectResult[],
          incomplete: false,
        }));
      return { published: true, publication: live, summary: this.summarize(items), items };
    }

    const { rows } = await this.compute(exam, visible);
    const items = rows
      .filter((r) => filter(r.sectionId, r.classId))
      .map((r) => ({
        student: r.student,
        classId: r.classId,
        className: r.className,
        sectionId: r.sectionId,
        sectionName: r.sectionName,
        totalObtained: r.result.totalObtained,
        totalMax: r.result.totalMax,
        percentage: r.result.percentage,
        grade: r.result.grade,
        gradePoint: r.result.gradePoint,
        isPass: r.result.isPass,
        sectionRank: r.sectionRank,
        classRank: r.classRank,
        subjects: r.result.subjects,
        incomplete: r.result.missingPaperIds.length > 0,
      }));
    return { published: false, publication: null, summary: this.summarize(items.filter((i) => !i.incomplete)), items };
  }

  async publish(viewer: Viewer, access: AccessContext, examId: string) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, examId);
    if (!access.hasAtCampus('results:approve', exam.campusId)) throw new ForbiddenException('You cannot publish results at this campus.');
    if (exam.status !== 'SCHEDULED') throw new ConflictException(exam.status === 'PUBLISHED' ? 'Results are already published.' : 'Schedule the exam and approve all marks first.');
    const readiness = await this.readiness(viewer, examId);
    if (!readiness.ready) {
      const s = readiness.sheets;
      throw new ConflictException(`All mark sheets must be approved first (${s.approved} of ${s.total} approved; ${s.submitted} awaiting approval, ${s.draft + s.notStarted} not submitted).`);
    }
    const { rows } = await this.compute(exam);
    const incomplete = rows.filter((r) => r.result.missingPaperIds.length > 0);
    if (incomplete.length) {
      throw new ConflictException(`${incomplete.length} student(s) are missing marks (e.g. ${incomplete[0]!.student.firstName} ${incomplete[0]!.student.lastName}). Reopen their mark sheets and complete them.`);
    }
    if (!rows.length) throw new ConflictException('No students to publish results for.');

    const done = await this.prisma.$transaction(
      async (tx) => {
        const { count } = await tx.exam.updateMany({ where: { id: examId, status: 'SCHEDULED' }, data: { status: 'PUBLISHED' } });
        if (!count) throw new ConflictException('The exam was changed by someone else. Reload and try again.');
        const publication = await tx.examPublication.create({
          data: { organizationId: rs.organizationId, campusId: exam.campusId, examId, publishedById: viewer.userId },
          select: { id: true },
        });
        await tx.examResult.createMany({
          data: rows.map((r) => ({
            organizationId: rs.organizationId,
            campusId: exam.campusId,
            publicationId: publication.id,
            examId,
            studentId: r.student.id,
            classId: r.classId,
            sectionId: r.sectionId,
            totalObtained: r.result.totalObtained,
            totalMax: r.result.totalMax,
            percentage: r.result.percentage,
            grade: r.result.grade,
            gradePoint: r.result.gradePoint,
            isPass: r.result.isPass,
            sectionRank: r.sectionRank,
            classRank: r.classRank,
            subjects: r.result.subjects as unknown as Prisma.InputJsonValue,
          })),
        });
        const passed = rows.filter((r) => r.result.isPass).length;
        await this.audit.record(
          {
            action: 'PUBLISH',
            module: 'results',
            entityType: 'ExamPublication',
            entityId: publication.id,
            campusId: exam.campusId,
            summary: `${exam.name}: results published for ${rows.length} students (${passed} passed)`,
          },
          tx,
        );
        return { publicationId: publication.id, students: rows.length, passed };
      },
      { timeout: 60_000 },
    );
    this.events.fire('Results', () => this.events.resultsPublished(done.publicationId));
    return done;
  }

  async withdraw(viewer: Viewer, access: AccessContext, examId: string, input: WithdrawResultsInput) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, examId);
    if (!access.hasAtCampus('results:reject', exam.campusId)) throw new ForbiddenException('You cannot withdraw results at this campus.');
    if (exam.status !== 'PUBLISHED') throw new ConflictException('Results are not published.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.exam.updateMany({ where: { id: examId, status: 'PUBLISHED' }, data: { status: 'SCHEDULED' } });
      if (!count) throw new ConflictException('The exam was changed by someone else. Reload and try again.');
      // The update above locks the exam row; publishing a term result locks it too, so neither can slip past the other.
      const used = await tx.termResultPublication.findFirst({ where: { withdrawnAt: null, termResult: { exams: { some: { examId } } } }, select: { termResult: { select: { name: true } } } });
      if (used) throw new ConflictException(`These results are part of the published result “${used.termResult.name}”. Withdraw that first.`);
      await tx.examPublication.updateMany({
        where: { examId, withdrawnAt: null },
        data: { withdrawnAt: new Date(), withdrawnById: viewer.userId, withdrawReason: input.reason },
      });
      await this.audit.record(
        { action: 'UNPUBLISH', module: 'results', entityType: 'Exam', entityId: examId, campusId: exam.campusId, summary: `${exam.name}: results withdrawn — ${input.reason}` },
        tx,
      );
      return { status: 'SCHEDULED' as const };
    });
  }

  // ── Student-facing views ───────────────────────────────────────────────────

  async visibleStudent(rs: RecordScope, studentId: string) {
    const student = await this.prisma.student.findFirst({
      where: { AND: [{ id: studentId }, RecordScopeService.studentWhere(rs)] },
      select: { id: true, firstName: true, lastName: true, admissionNumber: true, dateOfBirth: true, gender: true, campusId: true },
    });
    if (!student) throw new NotFoundException('Student not found.');
    return student;
  }

  /** Published results of one student, newest first. */
  async studentResults(viewer: Viewer, studentId: string) {
    const rs = await this.access.resolve(viewer);
    await this.visibleStudent(rs, studentId);
    const rows = await this.prisma.examResult.findMany({
      where: { studentId, organizationId: rs.organizationId, publication: { withdrawnAt: null } },
      select: {
        percentage: true,
        totalObtained: true,
        totalMax: true,
        grade: true,
        isPass: true,
        sectionRank: true,
        classRank: true,
        exam: { select: { id: true, name: true, type: true, startDate: true, endDate: true, academicYear: { select: { name: true } } } },
        schoolClass: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: { exam: { startDate: 'desc' } },
    });
    return present(rows);
  }

  /** The parts of a report card that don't depend on marks: student, roll number, guardian and attendance. */
  async cardPeople(studentIds: string[], placements: ReadonlyMap<string, string>, exam: { academicYearId: string; startDate: Date; endDate: Date }, from: Date) {
    const [students, enrollments, guardians, attendance] = await Promise.all([
      this.prisma.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, firstName: true, lastName: true, admissionNumber: true, dateOfBirth: true, gender: true } }),
      this.prisma.enrollment.findMany({ where: { ...rosterWindow(exam), studentId: { in: studentIds } }, select: { studentId: true, sectionId: true, rollNumber: true }, orderBy: { startDate: 'asc' } }),
      this.prisma.studentGuardian.findMany({ where: { studentId: { in: studentIds }, isPrimary: true }, select: { studentId: true, relationship: true, guardian: { select: { firstName: true, lastName: true } } } }),
      this.prisma.studentAttendance.groupBy({
        by: ['studentId', 'status'],
        where: { studentId: { in: studentIds }, date: { gte: from, lte: exam.endDate }, periodId: null },
        _count: { _all: true },
      }),
    ]);
    return new Map(
      students.map((student) => {
        const guardian = guardians.find((g) => g.studentId === student.id);
        const counts: AttendanceCounts = {};
        for (const a of attendance) if (a.studentId === student.id) counts[a.status] = a._count._all;
        return [
          student.id,
          {
            student: { ...student, rollNumber: enrollments.findLast((e) => e.studentId === student.id && e.sectionId === placements.get(student.id))?.rollNumber ?? null },
            guardian: guardian ? { relationship: guardian.relationship, guardian: guardian.guardian } : null,
            attendance: { ...summarizeAttendance(counts), counts, from: fromDateOnly(from), to: fromDateOnly(exam.endDate) },
          },
        ] as const;
      }),
    );
  }

  /** Which students' cards the viewer asked for and may see: one student, or a whole section. */
  async cardStudentWhere(rs: RecordScope, campusId: string, q: ReportCardsQuery): Promise<{ studentId?: string; sectionId?: string; student?: Prisma.StudentWhereInput }> {
    if (q.studentId) {
      await this.visibleStudent(rs, q.studentId);
      return { studentId: q.studentId };
    }
    if (!this.sectionVisible(rs, campusId)(q.sectionId!)) throw new NotFoundException('Section not found.');
    return { sectionId: q.sectionId!, student: RecordScopeService.studentWhere(rs) };
  }

  async cardHeader(organizationId: string, campusId: string) {
    const [organization, campus] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true, logoUrl: true } }),
      this.prisma.campus.findUniqueOrThrow({ where: { id: campusId }, select: { name: true, address: true, phone: true, email: true } }),
    ]);
    return { organization, campus };
  }

  async reportCard(viewer: Viewer, examId: string, studentId: string) {
    return (await this.reportCards(viewer, examId, { studentId }))[0]!;
  }

  /** Everything printable report cards need, from the published snapshot. A section's cards come in roll-number order. */
  async reportCards(viewer: Viewer, examId: string, q: ReportCardsQuery) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, examId);
    const live = { examId, publication: { withdrawnAt: null } } satisfies Prisma.ExamResultWhereInput;
    const results = await this.prisma.examResult.findMany({
      where: { ...live, ...(await this.cardStudentWhere(rs, exam.campusId, q)) },
      select: {
        studentId: true,
        classId: true,
        sectionId: true,
        totalObtained: true,
        totalMax: true,
        percentage: true,
        grade: true,
        gradePoint: true,
        isPass: true,
        sectionRank: true,
        classRank: true,
        subjects: true,
        publication: { select: { publishedAt: true } },
        schoolClass: { select: { name: true } },
        section: { select: { name: true } },
      },
    });
    if (!results.length) throw new NotFoundException(q.studentId ? 'No published result for this student in this exam.' : 'No published results for this section in this exam.');
    const [scale, header, people, classSizes, sectionSizes] = await Promise.all([
      this.scaleOf(exam.gradingScaleId),
      this.cardHeader(rs.organizationId, exam.campusId),
      this.cardPeople(results.map((x) => x.studentId), new Map(results.map((x) => [x.studentId, x.sectionId])), exam, exam.academicYear.startDate),
      this.prisma.examResult.groupBy({ by: ['classId'], where: live, _count: { _all: true } }),
      this.prisma.examResult.groupBy({ by: ['sectionId'], where: live, _count: { _all: true } }),
    ]);
    const cards = results.map((result) => {
      const person = people.get(result.studentId)!;
      return {
        ...header,
        exam: { id: exam.id, name: exam.name, type: exam.type, startDate: exam.startDate, endDate: exam.endDate, academicYear: exam.academicYear.name, session: exam.academicSession?.name ?? null },
        student: { ...person.student, className: result.schoolClass.name, sectionName: result.section.name },
        guardian: person.guardian,
        result: {
          totalObtained: Number(result.totalObtained),
          totalMax: Number(result.totalMax),
          percentage: Number(result.percentage),
          grade: result.grade,
          gradePoint: result.gradePoint === null ? null : Number(result.gradePoint),
          remark: scale.bands.find((b) => b.grade === result.grade)?.remark ?? null,
          isPass: result.isPass,
          sectionRank: result.sectionRank,
          classRank: result.classRank,
          sectionSize: sectionSizes.find((x) => x.sectionId === result.sectionId)!._count._all,
          classSize: classSizes.find((x) => x.classId === result.classId)!._count._all,
          subjects: result.subjects as unknown as SubjectResult[],
          publishedAt: result.publication.publishedAt,
        },
        attendance: person.attendance,
        gradingScale: scale,
      };
    });
    return present(cards.sort(byRollNumber));
  }
}

/** Roll number first, then name; students without a roll number come last. */
export function byRollNumber(a: { student: { rollNumber: number | null; firstName: string } }, b: { student: { rollNumber: number | null; firstName: string } }): number {
  return (a.student.rollNumber ?? 1e9) - (b.student.rollNumber ?? 1e9) || a.student.firstName.localeCompare(b.student.firstName);
}
