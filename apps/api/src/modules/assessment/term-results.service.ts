import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { coScholasticEntries, competitionRanks, computeTermResult, type CoScholasticEntry, type CoScholasticGradeOption, type SubjectResult, type TermExamShare, type TermStudentResult, type TermSubjectResult } from '@school/shared';
import type { ExamListQuery, ReportCardsQuery, TermResultInput, UpdateTermResultInput, WithdrawResultsInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { RecordScope, Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { AssessmentAccess } from './assessment.helpers.js';
import { ResultsService, byRollNumber } from './results.service.js';

const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const TERM_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  academicSessionId: true,
  gradingScaleId: true,
  name: true,
  status: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  academicYear: { select: { id: true, name: true, startDate: true } },
  academicSession: { select: { id: true, name: true } },
  gradingScale: { select: { id: true, name: true, passingPercent: true } },
  exams: {
    select: { weight: true, exam: { select: { id: true, name: true, type: true, status: true, startDate: true, endDate: true } } },
    orderBy: [{ exam: { startDate: 'asc' } }, { exam: { name: 'asc' } }],
  },
} as const satisfies Prisma.TermResultSelect;
type Term = Prisma.TermResultGetPayload<{ select: typeof TERM_SELECT }>;

const ROW_SELECT = {
  studentId: true,
  classId: true,
  sectionId: true,
  percentage: true,
  grade: true,
  gradePoint: true,
  isPass: true,
  isComplete: true,
  sectionRank: true,
  classRank: true,
  exams: true,
  subjects: true,
  coScholastic: true,
  student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
  schoolClass: { select: { name: true, gradeLevel: true } },
  section: { select: { name: true } },
} as const satisfies Prisma.TermResultRowSelect;

interface TermRow extends TermStudentResult {
  student: { id: string; firstName: string; lastName: string; admissionNumber: string };
  classId: string;
  className: string;
  gradeLevel: number;
  sectionId: string;
  sectionName: string;
  sectionRank: number | null;
  classRank: number | null;
  /** Approved co-scholastic grades of the student's section; never part of the percentage. */
  coScholastic: CoScholasticEntry[];
}

/**
 * Term and annual results: published exam results combined by weight. Publishing needs every exam's
 * results to be published, and stores a fixed snapshot. While it is published, those exams can't be withdrawn.
 */
@Injectable()
export class TermResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly exams: ResultsService,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  private async find(rs: RecordScope, id: string, campusIds: readonly string[] = rs.campusIds): Promise<Term> {
    const term = await this.prisma.termResult.findFirst({ where: { id, organizationId: rs.organizationId, campusId: { in: [...campusIds] } }, select: TERM_SELECT });
    if (!term) throw new NotFoundException('Result not found.');
    return term;
  }

  async list(viewer: Viewer, q: ExamListQuery) {
    const rs = await this.access.resolve(viewer);
    const status = q.status === 'PUBLISHED' || q.status === 'DRAFT' ? q.status : undefined;
    const where: Prisma.TermResultWhereInput = {
      organizationId: rs.organizationId,
      campusId: { in: rs.campusIds.filter((c) => !q.campusId || c === q.campusId) },
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(status ? { status } : {}),
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.termResult.findMany({ where, select: TERM_SELECT, orderBy: orderByFor(q, ['name', 'status', 'createdAt'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.termResult.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  async get(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id);
    const publications = await this.prisma.termResultPublication.findMany({
      where: { termResultId: id },
      select: { id: true, publishedAt: true, withdrawnAt: true, withdrawReason: true, publishedBy: PERSON, withdrawnBy: PERSON, _count: { select: { rows: true } } },
      orderBy: { publishedAt: 'desc' },
    });
    return present({ ...term, publications });
  }

  // ── Setup ──────────────────────────────────────────────────────────────────

  private async validateRefs(rs: RecordScope, campusId: string, academicYearId: string, input: UpdateTermResultInput) {
    const [year, session, scale, exams] = await Promise.all([
      this.prisma.academicYear.count({ where: { id: academicYearId, organizationId: rs.organizationId } }),
      input.academicSessionId ? this.prisma.academicSession.count({ where: { id: input.academicSessionId, academicYearId } }) : 1,
      this.prisma.gradingScale.count({ where: { id: input.gradingScaleId, organizationId: rs.organizationId, isActive: true, bands: { some: {} } } }),
      this.prisma.exam.count({ where: { id: { in: input.exams.map((e) => e.examId) }, organizationId: rs.organizationId, campusId, academicYearId } }),
    ]);
    if (!year) throw new BadRequestException('Academic year not found.');
    if (!session) throw new BadRequestException('The term must belong to the selected academic year.');
    if (!scale) throw new BadRequestException('Choose an active grading scale that has grade bands.');
    if (exams !== input.exams.length) throw new BadRequestException('Every exam must belong to this campus and academic year.');
  }

  async create(viewer: Viewer, input: TermResultInput) {
    const rs = await this.access.resolve(viewer);
    if (!rs.fullCampusIds.includes(input.campusId)) throw new NotFoundException('Campus not found.');
    await this.validateRefs(rs, input.campusId, input.academicYearId, input);
    const { exams, ...data } = input;
    return this.prisma.$transaction(async (tx) => {
      const term = await tx.termResult.create({ data: { ...data, organizationId: rs.organizationId, createdById: viewer.userId, exams: { create: exams } }, select: TERM_SELECT });
      await this.audit.record({ action: 'CREATE', module: 'results', entityType: 'TermResult', entityId: term.id, campusId: term.campusId, summary: `Created result ${term.name}: ${describe(term)}` }, tx);
      return present(term);
    });
  }

  async update(viewer: Viewer, id: string, input: UpdateTermResultInput) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id, rs.fullCampusIds);
    await this.validateRefs(rs, term.campusId, term.academicYearId, input);
    const { exams, ...data } = input;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.termResult.updateMany({ where: { id, status: 'DRAFT' }, data });
      if (!count) throw new ConflictException('This result is published. Withdraw it before changing it.');
      await tx.termResultExam.deleteMany({ where: { termResultId: id } });
      await tx.termResultExam.createMany({ data: exams.map((e) => ({ ...e, termResultId: id })) });
      const after = await tx.termResult.findUniqueOrThrow({ where: { id }, select: TERM_SELECT });
      await this.audit.record({ action: 'UPDATE', module: 'results', entityType: 'TermResult', entityId: id, campusId: term.campusId, summary: `Updated result ${after.name}: ${describe(after)} (was ${describe(term)})` }, tx);
      return present(after);
    });
  }

  async remove(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id, rs.fullCampusIds);
    await this.prisma.$transaction(async (tx) => {
      if (await tx.termResultPublication.count({ where: { termResultId: id } })) throw new ConflictException('This result has been published before, so it is kept for the record.');
      if (await tx.coScholasticSheet.count({ where: { termResultId: id } })) throw new ConflictException('Co-scholastic grades have been entered for this result, so it is kept.');
      const { count } = await tx.termResult.deleteMany({ where: { id, status: 'DRAFT' } });
      if (!count) throw new ConflictException('Only draft results can be deleted.');
      await this.audit.record({ action: 'DELETE', module: 'results', entityType: 'TermResult', entityId: id, campusId: term.campusId, summary: `Deleted result ${term.name}` }, tx);
    });
  }

  // ── Calculation ────────────────────────────────────────────────────────────

  /** Combine the published exam results. A student is placed in the class and section of their latest exam. */
  private async compute(tx: Tx, term: Term, organizationId: string): Promise<TermRow[]> {
    const examIds = term.exams.map((e) => e.exam.id);
    const [scale, results, papers] = await Promise.all([
      this.exams.scaleOf(term.gradingScaleId),
      tx.examResult.findMany({
        where: { examId: { in: examIds }, publication: { withdrawnAt: null } },
        select: {
          examId: true,
          classId: true,
          sectionId: true,
          totalObtained: true,
          totalMax: true,
          subjects: true,
          student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
          schoolClass: { select: { name: true, gradeLevel: true } },
          section: { select: { name: true } },
        },
      }),
      tx.examPaper.findMany({ where: { examId: { in: examIds } }, select: { id: true, subjectId: true } }),
    ]);
    const subjectOf = new Map(papers.map((p) => [p.id, p.subjectId]));
    const byStudent = new Map<string, Map<string, (typeof results)[number]>>();
    for (const r of results) {
      const own = byStudent.get(r.student.id) ?? new Map<string, (typeof results)[number]>();
      own.set(r.examId, r);
      byStudent.set(r.student.id, own);
    }
    const rows = [...byStudent.values()].map((own): TermRow => {
      const latest = own.get(term.exams.findLast((e) => own.has(e.exam.id))!.exam.id)!;
      const result = computeTermResult(
        term.exams.map((e) => {
          const r = own.get(e.exam.id);
          return {
            examId: e.exam.id,
            name: e.exam.name,
            weight: Number(e.weight),
            result: r
              ? {
                  totalObtained: Number(r.totalObtained),
                  totalMax: Number(r.totalMax),
                  subjects: (r.subjects as unknown as SubjectResult[]).map((s) => ({ ...s, subjectId: subjectOf.get(s.paperId) ?? s.subjectCode })),
                }
              : null,
          };
        }),
        scale,
      );
      return {
        ...result,
        student: latest.student,
        classId: latest.classId,
        className: latest.schoolClass.name,
        gradeLevel: latest.schoolClass.gradeLevel,
        sectionId: latest.sectionId,
        sectionName: latest.section.name,
        sectionRank: null,
        classRank: null,
        coScholastic: [],
      };
    });
    await this.attachCoScholastic(tx, term, organizationId, rows);
    // Ranking compares like with like: only students with a result in every exam.
    const complete = rows.filter((r) => r.isComplete);
    for (const [group, rank] of [['sectionId', 'sectionRank'], ['classId', 'classRank']] as const) {
      for (const key of new Set(complete.map((r) => r[group]))) {
        const members = complete.filter((r) => r[group] === key);
        const ranks = competitionRanks(members.map((r) => ({ key: r.student.id, score: r.percentage })));
        for (const r of members) r[rank] = ranks.get(r.student.id)!;
      }
    }
    return rows.sort(
      (a, b) => a.gradeLevel - b.gradeLevel || a.sectionName.localeCompare(b.sectionName) || (a.sectionRank ?? 1e9) - (b.sectionRank ?? 1e9) || a.student.firstName.localeCompare(b.student.firstName),
    );
  }

  /**
   * Co-scholastic grades from approved sheets only, for each student's (latest) section. Areas that are no longer
   * active are left out. Reported beside the result; never part of its percentage, grade or rank.
   */
  private async attachCoScholastic(tx: Tx, term: Term, organizationId: string, rows: TermRow[]) {
    const [areas, grades] = await Promise.all([
      tx.coScholasticArea.findMany({ where: { organizationId, isActive: true }, select: { id: true, name: true, sortOrder: true, grades: true } }),
      tx.coScholasticGrade.findMany({
        where: { sheet: { termResultId: term.id, status: 'APPROVED' } },
        select: { studentId: true, areaId: true, grade: true, remarks: true, sheet: { select: { sectionId: true } } },
      }),
    ]);
    if (!grades.length) return;
    const info = areas.map((a) => ({ ...a, grades: a.grades as unknown as CoScholasticGradeOption[] }));
    for (const row of rows) {
      row.coScholastic = coScholasticEntries(info, grades.filter((g) => g.studentId === row.student.id && g.sheet.sectionId === row.sectionId));
    }
  }

  /** The published snapshot, or a live preview once every exam is published. Teachers see their sections only. */
  async results(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id);
    const visible = this.exams.sectionVisible(rs, term.campusId);
    const waitingFor = term.exams.filter((e) => e.exam.status !== 'PUBLISHED').map((e) => e.exam.name);
    const published = term.status === 'PUBLISHED';
    let rows: TermRow[] = [];
    if (published) {
      const stored = await this.prisma.termResultRow.findMany({
        where: { publication: { termResultId: id, withdrawnAt: null } },
        select: ROW_SELECT,
        orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { section: { name: 'asc' } }, { sectionRank: { sort: 'asc', nulls: 'last' } }, { student: { firstName: 'asc' } }],
      });
      rows = stored.map((r) => ({ ...fromRow(r), student: r.student, gradeLevel: r.schoolClass.gradeLevel }));
    } else if (!waitingFor.length) {
      rows = await this.compute(this.prisma, term, rs.organizationId);
    }
    const items = rows.filter((r) => visible(r.sectionId));
    return { published, waitingFor, summary: this.exams.summarize(items), items };
  }

  // ── Publish and withdraw ───────────────────────────────────────────────────

  async publish(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const { campusId } = await this.find(rs, id, rs.fullCampusIds);
    const done = await this.prisma.$transaction(
      async (tx) => {
        const { count } = await tx.termResult.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'PUBLISHED' } });
        if (!count) throw new ConflictException('This result is already published.');
        // Lock the exams so none can be withdrawn while the snapshot is taken.
        await tx.$queryRaw`SELECT e."id" FROM "exams" e JOIN "term_result_exams" t ON t."exam_id" = e."id" WHERE t."term_result_id" = ${id}::uuid ORDER BY e."id" FOR UPDATE OF e`;
        const term = await tx.termResult.findUniqueOrThrow({ where: { id }, select: TERM_SELECT });
        const waiting = term.exams.filter((e) => e.exam.status !== 'PUBLISHED').map((e) => e.exam.name);
        if (waiting.length) throw new ConflictException(`Publish the results of ${waiting.join(' and ')} first.`);
        // Co-scholastic sheets that were started must be approved (their writes share-lock this term result row).
        const unapproved = await tx.coScholasticSheet.findMany({
          where: { termResultId: id, status: { not: 'APPROVED' } },
          select: { section: { select: { name: true, schoolClass: { select: { name: true } } } } },
        });
        if (unapproved.length) {
          const names = unapproved.map((u) => `${u.section.schoolClass.name} ${u.section.name}`);
          throw new ConflictException(`Approve the co-scholastic grades of ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} first.`);
        }
        const rows = await this.compute(tx, term, rs.organizationId);
        if (!rows.length) throw new ConflictException('No students to publish results for.');
        const publication = await tx.termResultPublication.create({ data: { organizationId: rs.organizationId, campusId, termResultId: id, publishedById: viewer.userId }, select: { id: true } });
        await tx.termResultRow.createMany({
          data: rows.map((r) => ({
            organizationId: rs.organizationId,
            campusId,
            publicationId: publication.id,
            studentId: r.student.id,
            classId: r.classId,
            sectionId: r.sectionId,
            percentage: r.percentage,
            grade: r.grade,
            gradePoint: r.gradePoint,
            isPass: r.isPass,
            isComplete: r.isComplete,
            sectionRank: r.sectionRank,
            classRank: r.classRank,
            exams: r.exams as unknown as Prisma.InputJsonValue,
            subjects: r.subjects as unknown as Prisma.InputJsonValue,
            coScholastic: r.coScholastic as unknown as Prisma.InputJsonValue,
          })),
        });
        const passed = rows.filter((r) => r.isPass).length;
        const incomplete = rows.filter((r) => !r.isComplete).length;
        await this.audit.record(
          { action: 'PUBLISH', module: 'results', entityType: 'TermResultPublication', entityId: publication.id, campusId, summary: `${term.name}: published for ${rows.length} students (${passed} passed, ${incomplete} without every exam); ${describe(term)}` },
          tx,
        );
        return { publicationId: publication.id, students: rows.length, passed, incomplete };
      },
      { timeout: 60_000 },
    );
    this.events.fire('Term results', () => this.events.termResultPublished(done.publicationId));
    return done;
  }

  async withdraw(viewer: Viewer, id: string, input: WithdrawResultsInput) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id, rs.fullCampusIds);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.termResult.updateMany({ where: { id, status: 'PUBLISHED' }, data: { status: 'DRAFT' } });
      if (!count) throw new ConflictException('This result is not published.');
      await tx.termResultPublication.updateMany({ where: { termResultId: id, withdrawnAt: null }, data: { withdrawnAt: new Date(), withdrawnById: viewer.userId, withdrawReason: input.reason } });
      await this.audit.record({ action: 'UNPUBLISH', module: 'results', entityType: 'TermResult', entityId: id, campusId: term.campusId, summary: `${term.name}: withdrawn — ${input.reason}` }, tx);
      return { status: 'DRAFT' as const };
    });
  }

  // ── Student-facing views ───────────────────────────────────────────────────

  async studentResults(viewer: Viewer, studentId: string) {
    const rs = await this.access.resolve(viewer);
    await this.exams.visibleStudent(rs, studentId);
    const rows = await this.prisma.termResultRow.findMany({
      where: { studentId, organizationId: rs.organizationId, publication: { withdrawnAt: null } },
      select: { ...ROW_SELECT, publication: { select: { publishedAt: true, termResult: { select: { id: true, name: true, academicYear: { select: { name: true } } } } } } },
      orderBy: { publication: { publishedAt: 'desc' } },
    });
    return present(rows.map((r) => ({ ...fromRow(r), termResult: r.publication.termResult, publishedAt: r.publication.publishedAt })));
  }

  async reportCards(viewer: Viewer, id: string, q: ReportCardsQuery) {
    const rs = await this.access.resolve(viewer);
    const term = await this.find(rs, id);
    const live = { publication: { termResultId: id, withdrawnAt: null } } satisfies Prisma.TermResultRowWhereInput;
    const rows = await this.prisma.termResultRow.findMany({
      where: { ...live, ...(await this.exams.cardStudentWhere(rs, term.campusId, q)) },
      select: { ...ROW_SELECT, publication: { select: { publishedAt: true } } },
    });
    if (!rows.length) throw new NotFoundException(q.studentId ? 'No published result for this student.' : 'No published results for this section.');
    const last = term.exams.reduce((a, e) => (e.exam.endDate > a.endDate ? e.exam : a), term.exams[0]!.exam);
    const [scale, header, people, classSizes, sectionSizes] = await Promise.all([
      this.exams.scaleOf(term.gradingScaleId),
      this.exams.cardHeader(rs.organizationId, term.campusId),
      this.exams.cardPeople(rows.map((r) => r.studentId), new Map(rows.map((r) => [r.studentId, r.sectionId])), { academicYearId: term.academicYearId, startDate: term.academicYear.startDate, endDate: last.endDate }, term.academicYear.startDate),
      this.prisma.termResultRow.groupBy({ by: ['classId'], where: { ...live, isComplete: true }, _count: { _all: true } }),
      this.prisma.termResultRow.groupBy({ by: ['sectionId'], where: { ...live, isComplete: true }, _count: { _all: true } }),
    ]);
    const cards = rows.map((r) => {
      const person = people.get(r.studentId)!;
      const { coScholastic, ...result } = fromRow(r);
      return {
        ...header,
        term: { id: term.id, name: term.name, academicYear: term.academicYear.name, session: term.academicSession?.name ?? null },
        student: { ...person.student, className: result.className, sectionName: result.sectionName },
        guardian: person.guardian,
        result: {
          ...result,
          remark: scale.bands.find((b) => b.grade === result.grade)?.remark ?? null,
          sectionSize: sectionSizes.find((x) => x.sectionId === r.sectionId)?._count._all ?? 0,
          classSize: classSizes.find((x) => x.classId === r.classId)?._count._all ?? 0,
          publishedAt: r.publication.publishedAt,
        },
        attendance: person.attendance,
        gradingScale: scale,
        /** A separate part of the card: never mixed into the percentage. */
        coScholastic,
      };
    });
    return present(cards.sort(byRollNumber));
  }
}

const describe = (t: Term) => t.exams.map((e) => `${e.exam.name} ${Number(e.weight)}%`).join(' + ');

/** A stored snapshot row as numbers and typed JSON. */
function fromRow(r: Omit<Prisma.TermResultRowGetPayload<{ select: typeof ROW_SELECT }>, 'student'>) {
  return {
    classId: r.classId,
    className: r.schoolClass.name,
    sectionId: r.sectionId,
    sectionName: r.section.name,
    percentage: Number(r.percentage),
    grade: r.grade,
    gradePoint: r.gradePoint === null ? null : Number(r.gradePoint),
    isPass: r.isPass,
    isComplete: r.isComplete,
    sectionRank: r.sectionRank,
    classRank: r.classRank,
    exams: r.exams as unknown as TermExamShare[],
    subjects: r.subjects as unknown as TermSubjectResult[],
    coScholastic: r.coScholastic as unknown as CoScholasticEntry[],
  };
}
