import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EXAM_STATUS_LABELS, EXAM_TRANSITIONS } from '@school/shared';
import type {
  CreateExamInput,
  ExamListQuery,
  ExamPaperInput,
  ExamStatusInput,
  PapersFromCurriculumInput,
  UpdateExamInput,
  UpdateExamPaperInput,
} from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { DataScope } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { AssessmentAccess, EXAM_SUMMARY_SELECT, type ExamSummary } from './assessment.helpers.js';

const PAPER_SELECT = {
  id: true,
  examId: true,
  classId: true,
  subjectId: true,
  paperDate: true,
  startTime: true,
  durationMinutes: true,
  maxMarks: true,
  passMarks: true,
  schoolClass: { select: { id: true, name: true, gradeLevel: true } },
  subject: { select: { id: true, name: true, code: true } },
  _count: { select: { marks: true } },
} as const satisfies Prisma.ExamPaperSelect;

@Injectable()
export class ExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
    private readonly events: NotificationEvents,
  ) {}

  async list(scope: DataScope, q: ExamListQuery) {
    const where: Prisma.ExamWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: [...scope.campusIds] },
      ...(q.campusId ? { AND: [{ campusId: q.campusId }] } : {}),
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.exam.findMany({
        where,
        select: { ...EXAM_SUMMARY_SELECT, _count: { select: { papers: true } } },
        orderBy: orderByFor(q, ['name', 'startDate', 'status', 'createdAt'], [{ startDate: 'desc' }, { name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.exam.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  async get(scope: DataScope, id: string) {
    const exam = await this.access.examInScope(scope.organizationId, scope.campusIds, id);
    const papers = await this.prisma.examPaper.findMany({
      where: { examId: id },
      select: PAPER_SELECT,
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { paperDate: { sort: 'asc', nulls: 'last' } }, { subject: { name: 'asc' } }],
    });
    return present({ ...exam, papers });
  }

  private async writable(scope: DataScope, id: string): Promise<ExamSummary> {
    return this.access.examInScope(scope.organizationId, fullCampusIds(scope), id);
  }

  private assertNotPublished(exam: ExamSummary) {
    if (exam.status === 'PUBLISHED') throw new ConflictException('Results are published. Withdraw them before changing the exam.');
  }

  private async validateRefs(scope: DataScope, input: { academicYearId: string; academicSessionId?: string | null; gradingScaleId?: string; startDate?: string; endDate?: string }) {
    const year = await this.prisma.academicYear.findFirst({
      where: { id: input.academicYearId, organizationId: scope.organizationId },
      select: { id: true, startDate: true, endDate: true, name: true },
    });
    if (!year) throw new BadRequestException('Academic year not found.');
    if (input.academicSessionId) {
      const session = await this.prisma.academicSession.findFirst({
        where: { id: input.academicSessionId, academicYearId: year.id },
        select: { id: true },
      });
      if (!session) throw new BadRequestException('The term must belong to the selected academic year.');
    }
    if (input.gradingScaleId) {
      const scale = await this.prisma.gradingScale.findFirst({
        where: { id: input.gradingScaleId, organizationId: scope.organizationId, isActive: true },
        select: { id: true, _count: { select: { bands: true } } },
      });
      if (!scale) throw new BadRequestException('Grading scale not found.');
      if (scale._count.bands === 0) throw new BadRequestException('The grading scale has no grade bands yet.');
    }
    const yStart = fromDateOnly(year.startDate);
    const yEnd = fromDateOnly(year.endDate);
    if ((input.startDate && input.startDate < yStart) || (input.endDate && input.endDate > yEnd)) {
      throw new BadRequestException(`Exam dates must fall within ${year.name} (${yStart} to ${yEnd}).`);
    }
  }

  async create(scope: DataScope, userId: string, input: CreateExamInput) {
    if (!fullCampusIds(scope).includes(input.campusId)) throw new NotFoundException('Campus not found.');
    await this.validateRefs(scope, input);
    return this.prisma.$transaction(async (tx) => {
      const exam = await tx.exam.create({
        data: {
          organizationId: scope.organizationId,
          campusId: input.campusId,
          academicYearId: input.academicYearId,
          academicSessionId: input.academicSessionId,
          gradingScaleId: input.gradingScaleId,
          name: input.name,
          type: input.type,
          startDate: toDateOnly(input.startDate),
          endDate: toDateOnly(input.endDate),
          instructions: input.instructions,
          createdById: userId,
        },
        select: EXAM_SUMMARY_SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'exams', entityType: 'Exam', entityId: exam.id, campusId: exam.campusId, summary: `Created exam ${exam.name}`, after: present(exam) },
        tx,
      );
      return present(exam);
    });
  }

  async update(scope: DataScope, id: string, input: UpdateExamInput) {
    const exam = await this.writable(scope, id);
    this.assertNotPublished(exam);
    const startDate = input.startDate ?? fromDateOnly(exam.startDate);
    const endDate = input.endDate ?? fromDateOnly(exam.endDate);
    if (endDate < startDate) throw new BadRequestException('The end date must be on or after the start date.');
    await this.validateRefs(scope, {
      academicYearId: exam.academicYearId,
      academicSessionId: input.academicSessionId,
      gradingScaleId: input.gradingScaleId,
      startDate,
      endDate,
    });
    const outside = await this.prisma.examPaper.count({
      where: { examId: id, OR: [{ paperDate: { lt: toDateOnly(startDate) } }, { paperDate: { gt: toDateOnly(endDate) } }] },
    });
    if (outside) throw new BadRequestException(`${outside} paper(s) are scheduled outside the new dates. Move them first.`);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.exam.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.academicSessionId !== undefined ? { academicSessionId: input.academicSessionId } : {}),
          ...(input.gradingScaleId !== undefined ? { gradingScaleId: input.gradingScaleId } : {}),
          ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
          startDate: toDateOnly(startDate),
          endDate: toDateOnly(endDate),
        },
        select: EXAM_SUMMARY_SELECT,
      });
      await this.audit.record(
        { action: 'UPDATE', module: 'exams', entityType: 'Exam', entityId: id, campusId: exam.campusId, summary: `Updated exam ${after.name}`, before: present(exam), after: present(after) },
        tx,
      );
      return present(after);
    });
  }

  async setStatus(scope: DataScope, id: string, input: ExamStatusInput) {
    const exam = await this.writable(scope, id);
    if (!EXAM_TRANSITIONS[exam.status].includes(input.status)) {
      throw new BadRequestException(`An exam that is ${EXAM_STATUS_LABELS[exam.status].toLowerCase()} can't be moved to ${EXAM_STATUS_LABELS[input.status].toLowerCase()} here.`);
    }
    if (exam.status === 'PUBLISHED') throw new ConflictException('Withdraw the published results instead.');
    if (input.status === 'SCHEDULED') {
      const papers = await this.prisma.examPaper.count({ where: { examId: id } });
      if (!papers) throw new BadRequestException('Add at least one paper before scheduling the exam.');
    }
    if (input.status === 'DRAFT') {
      const marks = await this.prisma.mark.count({ where: { paper: { examId: id } } });
      if (marks) throw new ConflictException('Marks have already been entered for this exam, so it cannot go back to draft.');
    }
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.exam.updateMany({ where: { id, status: exam.status }, data: { status: input.status } });
      if (!count) throw new ConflictException('The exam was changed by someone else. Reload and try again.');
      await this.audit.record(
        {
          action: 'STATUS_CHANGED',
          module: 'exams',
          entityType: 'Exam',
          entityId: id,
          campusId: exam.campusId,
          summary: `${exam.name}: ${EXAM_STATUS_LABELS[exam.status]} → ${EXAM_STATUS_LABELS[input.status]}`,
          before: { status: exam.status },
          after: { status: input.status },
        },
        tx,
      );
      return { id, status: input.status };
    });
    if (input.status === 'SCHEDULED') this.events.fire('Exam scheduled', () => this.events.examScheduled(id));
    return done;
  }

  async remove(scope: DataScope, id: string) {
    const exam = await this.writable(scope, id);
    if (exam.status !== 'DRAFT') throw new ConflictException('Only draft exams can be deleted.');
    await this.prisma.$transaction(async (tx) => {
      const marks = await tx.mark.count({ where: { paper: { examId: id } } });
      if (marks) throw new ConflictException('Marks exist for this exam; it cannot be deleted.');
      const term = await tx.termResultExam.findFirst({ where: { examId: id }, select: { termResult: { select: { name: true } } } });
      if (term) throw new ConflictException(`This exam is part of the result “${term.termResult.name}”. Remove it from there first.`);
      await tx.markSheet.deleteMany({ where: { paper: { examId: id } } });
      await tx.examPaper.deleteMany({ where: { examId: id } });
      await tx.exam.delete({ where: { id } });
      await this.audit.record(
        { action: 'DELETE', module: 'exams', entityType: 'Exam', entityId: id, campusId: exam.campusId, summary: `Deleted exam ${exam.name}`, before: present(exam) },
        tx,
      );
    });
  }

  // ── Papers ─────────────────────────────────────────────────────────────────

  private assertPaperDate(exam: ExamSummary, paperDate: string | null | undefined) {
    if (!paperDate) return;
    const start = fromDateOnly(exam.startDate);
    const end = fromDateOnly(exam.endDate);
    if (paperDate < start || paperDate > end) throw new BadRequestException(`The paper date must be between ${start} and ${end}.`);
  }

  private async classAtCampus(organizationId: string, classId: string, campusId: string) {
    const schoolClass = await this.prisma.schoolClass.findFirst({
      where: { id: classId, organizationId, campusId },
      select: { id: true, name: true },
    });
    if (!schoolClass) throw new BadRequestException('The class must belong to the exam campus.');
    return schoolClass;
  }

  async addPaper(scope: DataScope, examId: string, input: ExamPaperInput) {
    const exam = await this.writable(scope, examId);
    this.assertNotPublished(exam);
    this.assertPaperDate(exam, input.paperDate);
    const schoolClass = await this.classAtCampus(scope.organizationId, input.classId, exam.campusId);
    const curriculum = await this.prisma.classSubject.findFirst({
      where: { classId: input.classId, subjectId: input.subjectId },
      select: { subject: { select: { name: true } } },
    });
    if (!curriculum) throw new BadRequestException(`This subject is not in the ${schoolClass.name} curriculum. Add it under Academics first.`);
    return this.prisma.$transaction(async (tx) => {
      const paper = await tx.examPaper.create({
        data: {
          organizationId: scope.organizationId,
          campusId: exam.campusId,
          examId,
          classId: input.classId,
          subjectId: input.subjectId,
          paperDate: input.paperDate ? toDateOnly(input.paperDate) : null,
          startTime: input.startTime,
          durationMinutes: input.durationMinutes,
          maxMarks: input.maxMarks,
          passMarks: input.passMarks,
        },
        select: PAPER_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'exams',
          entityType: 'ExamPaper',
          entityId: paper.id,
          campusId: exam.campusId,
          summary: `${exam.name}: added ${curriculum.subject.name} for ${schoolClass.name}`,
          after: present(paper),
        },
        tx,
      );
      return present(paper);
    });
  }

  async addPapersFromCurriculum(scope: DataScope, examId: string, input: PapersFromCurriculumInput) {
    const exam = await this.writable(scope, examId);
    this.assertNotPublished(exam);
    const classes = await this.prisma.schoolClass.findMany({
      where: { id: { in: input.classIds }, organizationId: scope.organizationId, campusId: exam.campusId },
      select: { id: true, name: true, classSubjects: { select: { subjectId: true } } },
    });
    if (classes.length !== new Set(input.classIds).size) throw new BadRequestException('Every class must belong to the exam campus.');
    const rows = classes.flatMap((c) =>
      c.classSubjects.map((cs) => ({
        organizationId: scope.organizationId,
        campusId: exam.campusId,
        examId,
        classId: c.id,
        subjectId: cs.subjectId,
        maxMarks: input.maxMarks,
        passMarks: input.passMarks,
      })),
    );
    if (!rows.length) throw new BadRequestException('The selected classes have no curriculum subjects. Add them under Academics first.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.examPaper.createMany({ data: rows, skipDuplicates: true });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'exams',
          entityType: 'ExamPaper',
          entityId: examId,
          campusId: exam.campusId,
          summary: `${exam.name}: added ${count} paper(s) from the curriculum of ${classes.map((c) => c.name).join(', ')}`,
        },
        tx,
      );
      return { created: count, skipped: rows.length - count };
    });
  }

  private async paperOf(examId: string, paperId: string) {
    const paper = await this.prisma.examPaper.findFirst({ where: { id: paperId, examId }, select: PAPER_SELECT });
    if (!paper) throw new NotFoundException('Paper not found.');
    return paper;
  }

  async updatePaper(scope: DataScope, examId: string, paperId: string, input: UpdateExamPaperInput) {
    const exam = await this.writable(scope, examId);
    this.assertNotPublished(exam);
    const paper = await this.paperOf(examId, paperId);
    this.assertPaperDate(exam, input.paperDate);
    const maxMarks = input.maxMarks ?? Number(paper.maxMarks);
    const passMarks = input.passMarks ?? Number(paper.passMarks);
    if (passMarks > maxMarks) throw new BadRequestException('Pass marks cannot exceed the maximum marks.');
    const marksChanged = maxMarks !== Number(paper.maxMarks) || passMarks !== Number(paper.passMarks);
    if (marksChanged) {
      const locked = await this.prisma.markSheet.count({ where: { paperId, status: { in: ['SUBMITTED', 'APPROVED'] } } });
      if (locked) throw new ConflictException('Mark sheets for this paper are submitted or approved. Reopen them before changing its marks.');
      const above = await this.prisma.mark.count({ where: { paperId, marksObtained: { gt: maxMarks } } });
      if (above) throw new ConflictException(`${above} student(s) already have more than ${maxMarks} marks in this paper.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.examPaper.update({
        where: { id: paperId },
        data: {
          ...(input.paperDate !== undefined ? { paperDate: input.paperDate ? toDateOnly(input.paperDate) : null } : {}),
          ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
          ...(input.durationMinutes !== undefined ? { durationMinutes: input.durationMinutes } : {}),
          maxMarks,
          passMarks,
        },
        select: PAPER_SELECT,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'exams',
          entityType: 'ExamPaper',
          entityId: paperId,
          campusId: exam.campusId,
          summary: `${exam.name}: updated ${paper.subject.name} for ${paper.schoolClass.name}`,
          before: present(paper),
          after: present(after),
        },
        tx,
      );
      return present(after);
    });
  }

  async removePaper(scope: DataScope, examId: string, paperId: string) {
    const exam = await this.writable(scope, examId);
    this.assertNotPublished(exam);
    const paper = await this.paperOf(examId, paperId);
    if (paper._count.marks) throw new ConflictException('Marks have been entered for this paper; it cannot be removed.');
    await this.prisma.$transaction(async (tx) => {
      await tx.markSheet.deleteMany({ where: { paperId } });
      await tx.examPaper.delete({ where: { id: paperId } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'exams',
          entityType: 'ExamPaper',
          entityId: paperId,
          campusId: exam.campusId,
          summary: `${exam.name}: removed ${paper.subject.name} for ${paper.schoolClass.name}`,
          before: present(paper),
        },
        tx,
      );
    });
  }
}
