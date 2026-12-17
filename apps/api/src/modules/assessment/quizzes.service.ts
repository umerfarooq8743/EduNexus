import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateQuizInput, FromBankInput, QuizListQuery, QuizQuestionInput, ReorderQuestionsInput, UpdateQuizInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { AssessmentAccess } from './assessment.helpers.js';
import { QuestionBankService } from './question-bank.service.js';
import { QuizAttemptsService } from './quiz-attempts.service.js';

export const QUIZ_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  sectionId: true,
  subjectId: true,
  title: true,
  instructions: true,
  status: true,
  opensAt: true,
  closesAt: true,
  timeLimitMinutes: true,
  maxAttempts: true,
  shuffleQuestions: true,
  showAnswers: true,
  publishedAt: true,
  closedAt: true,
  createdById: true,
  createdAt: true,
  section: { select: { id: true, name: true, classId: true, schoolClass: { select: { id: true, name: true } } } },
  subject: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.QuizSelect;

export type QuizRow = Prisma.QuizGetPayload<{ select: typeof QUIZ_SELECT }>;

export const QUESTION_SELECT = {
  id: true,
  position: true,
  type: true,
  text: true,
  options: true,
  correctOptionIds: true,
  acceptedAnswers: true,
  marks: true,
  explanation: true,
  sourceItemId: true,
} as const satisfies Prisma.QuizQuestionSelect;

/** Staff side of quizzes: setup, the frozen question paper, publishing, closing and results. */
@Injectable()
export class QuizzesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
    private readonly bank: QuestionBankService,
    private readonly attempts: QuizAttemptsService,
  ) {}

  where(rs: RecordScope): Prisma.QuizWhereInput {
    return { organizationId: rs.organizationId, campusId: { in: [...rs.campusIds] }, section: RecordScopeService.sectionWhere(rs) };
  }

  async findVisible(rs: RecordScope, id: string, tx: Tx = this.prisma): Promise<QuizRow> {
    const quiz = await tx.quiz.findFirst({ where: { AND: [{ id }, this.where(rs)] }, select: QUIZ_SELECT });
    if (!quiz) throw new NotFoundException('Quiz not found.');
    return quiz;
  }

  canManage(rs: RecordScope, viewer: Viewer, quiz: { campusId: string; createdById: string }) {
    return rs.fullCampusIds.includes(quiz.campusId) || quiz.createdById === viewer.userId;
  }

  private assertOwner(rs: RecordScope, viewer: Viewer, quiz: QuizRow) {
    if (!this.canManage(rs, viewer, quiz)) throw new ForbiddenException('You can only change quizzes you created.');
  }

  private assertDraft(quiz: QuizRow) {
    if (quiz.status !== 'DRAFT') throw new ConflictException('Questions are locked once a quiz is published.');
  }

  private log(tx: Tx, quiz: { id: string; campusId: string }, action: 'CREATE' | 'UPDATE' | 'DELETE' | 'PUBLISH', summary: string) {
    return this.audit.record({ action, module: 'quizzes', entityType: 'Quiz', entityId: quiz.id, campusId: quiz.campusId, summary }, tx);
  }

  async list(viewer: Viewer, q: QuizListQuery) {
    const rs = await this.access.resolve(viewer);
    const where: Prisma.QuizWhereInput = {
      AND: [
        this.where(rs),
        q.sectionId ? { sectionId: q.sectionId } : {},
        q.subjectId ? { subjectId: q.subjectId } : {},
        q.status ? { status: q.status } : {},
        q.search ? { title: { contains: q.search, mode: 'insensitive' as const } } : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.quiz.findMany({
        where,
        select: { ...QUIZ_SELECT, _count: { select: { questions: true, attempts: { where: { attemptNumber: 1, status: 'SUBMITTED' } } } } },
        orderBy: orderByFor(q, ['opensAt', 'closesAt', 'title', 'createdAt'], [{ opensAt: 'desc' }, { createdAt: 'desc' }]),
        ...pageArgs(q),
      }),
      this.prisma.quiz.count({ where }),
    ]);
    const sizes = await this.prisma.enrollment.groupBy({
      by: ['sectionId'],
      where: { sectionId: { in: [...new Set(items.map((i) => i.sectionId))] }, status: 'ACTIVE' },
      _count: { _all: true },
    });
    const sizeBy = new Map(sizes.map((s) => [s.sectionId, s._count._all]));
    return paginated(
      present(items.map(({ _count, ...quiz }) => ({ ...quiz, questions: _count.questions, attempted: _count.attempts, students: sizeBy.get(quiz.sectionId) ?? 0 }))),
      total,
      q,
    );
  }

  options(viewer: Viewer, access: AccessContext) {
    return this.access.teachingOptions(viewer, access.campusesWith('quizzes:create'));
  }

  async get(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    const questions = await this.prisma.quizQuestion.findMany({ where: { quizId: id }, select: QUESTION_SELECT, orderBy: { position: 'asc' } });
    const totalMarks = questions.reduce((sum, q) => sum + Math.round(q.marks.toNumber() * 100), 0) / 100;
    return present({ ...quiz, questions, totalMarks, canManage: this.canManage(rs, viewer, quiz) });
  }

  async create(viewer: Viewer, access: AccessContext, input: CreateQuizInput) {
    const rs = await this.access.resolve(viewer);
    const section = await this.prisma.section.findFirst({
      where: { AND: [{ id: input.sectionId }, RecordScopeService.sectionWhere(rs)] },
      select: { id: true, name: true, campusId: true, classId: true, schoolClass: { select: { name: true } } },
    });
    if (!section) throw new NotFoundException('Section not found.');
    if (!access.hasAtCampus('quizzes:create', section.campusId)) throw new ForbiddenException('You cannot create quizzes at this campus.');
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId: rs.organizationId, isCurrent: true }, select: { id: true } });
    if (!year) throw new BadRequestException('Set a current academic year first.');
    const curriculum = await this.prisma.classSubject.findFirst({ where: { classId: section.classId, subjectId: input.subjectId }, select: { subject: { select: { name: true } } } });
    if (!curriculum) throw new BadRequestException(`This subject is not taught in ${section.schoolClass.name}.`);
    if (!(await this.access.teaches(rs, viewer.userId, section, input.subjectId, year.id))) {
      throw new ForbiddenException('You can only create quizzes for subjects you teach in this section.');
    }
    return this.prisma.$transaction(async (tx) => {
      const quiz = await tx.quiz.create({
        data: {
          organizationId: rs.organizationId,
          campusId: section.campusId,
          academicYearId: year.id,
          sectionId: section.id,
          subjectId: input.subjectId,
          title: input.title,
          instructions: input.instructions,
          opensAt: new Date(input.opensAt),
          closesAt: new Date(input.closesAt),
          timeLimitMinutes: input.timeLimitMinutes,
          maxAttempts: input.maxAttempts,
          shuffleQuestions: input.shuffleQuestions,
          showAnswers: input.showAnswers,
          createdById: viewer.userId,
        },
        select: QUIZ_SELECT,
      });
      await this.log(tx, quiz, 'CREATE', `Quiz "${quiz.title}" created for ${section.schoolClass.name} ${section.name} (${curriculum.subject.name})`);
      return present(quiz);
    });
  }

  async update(viewer: Viewer, id: string, input: UpdateQuizInput) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    if (quiz.status === 'CLOSED') throw new ConflictException('Closed quizzes cannot be changed.');
    const data: Prisma.QuizUpdateInput = {};
    if (quiz.status === 'PUBLISHED') {
      const locked = (['opensAt', 'timeLimitMinutes', 'shuffleQuestions', 'showAnswers'] as const).filter((k) => input[k] !== undefined);
      if (locked.length) throw new ConflictException('Once published, only the title, instructions, closing time and number of attempts can change.');
      if (input.maxAttempts !== undefined && input.maxAttempts < quiz.maxAttempts) throw new ConflictException('The number of attempts can only be increased after publishing.');
      if (input.closesAt !== undefined && new Date(input.closesAt) <= new Date()) throw new BadRequestException('The new closing time must be in the future.');
    } else {
      if (input.opensAt !== undefined) data.opensAt = new Date(input.opensAt);
      if (input.timeLimitMinutes !== undefined) data.timeLimitMinutes = input.timeLimitMinutes;
      if (input.shuffleQuestions !== undefined) data.shuffleQuestions = input.shuffleQuestions;
      if (input.showAnswers !== undefined) data.showAnswers = input.showAnswers;
    }
    if (input.title !== undefined) data.title = input.title;
    if (input.instructions !== undefined) data.instructions = input.instructions;
    if (input.maxAttempts !== undefined) data.maxAttempts = input.maxAttempts;
    if (input.closesAt !== undefined) data.closesAt = new Date(input.closesAt);
    const opens = (data.opensAt as Date | undefined) ?? quiz.opensAt;
    const closes = (data.closesAt as Date | undefined) ?? quiz.closesAt;
    if (closes <= opens) throw new BadRequestException('The quiz must close after it opens.');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.quiz.update({ where: { id }, data, select: QUIZ_SELECT });
      await this.log(tx, after, 'UPDATE', `Quiz "${after.title}" updated`);
      return present(after);
    });
  }

  async remove(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    if (quiz.status !== 'DRAFT') throw new ConflictException('Only draft quizzes can be deleted. Close a published quiz instead.');
    await this.prisma.$transaction(async (tx) => {
      await tx.quiz.delete({ where: { id } });
      await this.log(tx, quiz, 'DELETE', `Draft quiz "${quiz.title}" deleted`);
    });
  }

  // ── Questions (draft only) ──────────────────────────────────────────────────

  private questionData(input: QuizQuestionInput) {
    return {
      type: input.type,
      text: input.text,
      options: input.options as Prisma.InputJsonValue,
      correctOptionIds: input.correctOptionIds,
      acceptedAnswers: input.acceptedAnswers,
      marks: input.marks,
      explanation: input.explanation,
    };
  }

  private async nextPosition(tx: Tx, quizId: string) {
    const last = await tx.quizQuestion.aggregate({ where: { quizId }, _max: { position: true } });
    return (last._max.position ?? -1) + 1;
  }

  async addQuestion(viewer: Viewer, id: string, input: QuizQuestionInput) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    return this.prisma.$transaction(async (tx) => {
      const q = await tx.quizQuestion.create({ data: { quizId: id, position: await this.nextPosition(tx, id), ...this.questionData(input) }, select: QUESTION_SELECT });
      await this.log(tx, quiz, 'UPDATE', `Question added to quiz "${quiz.title}"`);
      return present(q);
    });
  }

  async addFromBank(viewer: Viewer, id: string, input: FromBankInput) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    const items = await this.bank.itemsForQuiz(rs, viewer, input.itemIds, { campusId: quiz.campusId, subjectId: quiz.subjectId, classId: quiz.section.classId });
    return this.prisma.$transaction(async (tx) => {
      let position = await this.nextPosition(tx, id);
      await tx.quizQuestion.createMany({
        data: items.map((item) => ({
          quizId: id,
          position: position++,
          type: item.type,
          text: item.text,
          options: item.options as Prisma.InputJsonValue,
          correctOptionIds: item.correctOptionIds,
          acceptedAnswers: item.acceptedAnswers,
          marks: item.marks,
          explanation: item.explanation,
          sourceItemId: item.id,
        })),
      });
      await this.log(tx, quiz, 'UPDATE', `${items.length} question(s) copied from the bank into quiz "${quiz.title}"`);
      return { added: items.length };
    });
  }

  private async questionOf(quizId: string, questionId: string) {
    const q = await this.prisma.quizQuestion.findFirst({ where: { id: questionId, quizId }, select: { id: true } });
    if (!q) throw new NotFoundException('Question not found.');
  }

  async updateQuestion(viewer: Viewer, id: string, questionId: string, input: QuizQuestionInput) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    await this.questionOf(id, questionId);
    return this.prisma.$transaction(async (tx) => {
      const q = await tx.quizQuestion.update({ where: { id: questionId }, data: this.questionData(input), select: QUESTION_SELECT });
      await this.log(tx, quiz, 'UPDATE', `Question ${q.position + 1} of quiz "${quiz.title}" edited`);
      return present(q);
    });
  }

  async removeQuestion(viewer: Viewer, id: string, questionId: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    await this.questionOf(id, questionId);
    await this.prisma.$transaction(async (tx) => {
      await tx.quizQuestion.delete({ where: { id: questionId } });
      const rest = await tx.quizQuestion.findMany({ where: { quizId: id }, select: { id: true }, orderBy: { position: 'asc' } });
      for (const [i, q] of rest.entries()) await tx.quizQuestion.update({ where: { id: q.id }, data: { position: i } });
      await this.log(tx, quiz, 'UPDATE', `Question removed from quiz "${quiz.title}"`);
    });
  }

  async reorder(viewer: Viewer, id: string, input: ReorderQuestionsInput) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    const current = await this.prisma.quizQuestion.findMany({ where: { quizId: id }, select: { id: true } });
    const ids = new Set(current.map((q) => q.id));
    if (input.questionIds.length !== ids.size || input.questionIds.some((q) => !ids.has(q))) throw new BadRequestException('Send every question of the quiz exactly once.');
    await this.prisma.$transaction(async (tx) => {
      for (const [i, qid] of input.questionIds.entries()) await tx.quizQuestion.update({ where: { id: qid }, data: { position: i } });
    });
    return { reordered: input.questionIds.length };
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  async publish(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    this.assertDraft(quiz);
    const count = await this.prisma.quizQuestion.count({ where: { quizId: id } });
    if (count === 0) throw new BadRequestException('Add at least one question before publishing.');
    if (quiz.closesAt <= new Date()) throw new BadRequestException('The closing time has already passed. Change it before publishing.');
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.quiz.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      if (done.count === 0) throw new ConflictException('This quiz was published by someone else just now.');
      await this.log(tx, quiz, 'PUBLISH', `Quiz "${quiz.title}" published with ${count} question(s)`);
      return { status: 'PUBLISHED' as const };
    });
  }

  async close(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, quiz);
    if (quiz.status !== 'PUBLISHED') throw new ConflictException('Only published quizzes can be closed.');
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.quiz.updateMany({ where: { id, status: 'PUBLISHED' }, data: { status: 'CLOSED', closedAt: new Date() } });
      if (done.count === 0) throw new ConflictException('This quiz was closed by someone else just now.');
      await this.log(tx, quiz, 'UPDATE', `Quiz "${quiz.title}" closed`);
    });
    const finalized = await this.attempts.finalizeOpen({ quizId: id }, true);
    return { status: 'CLOSED' as const, autoSubmitted: finalized };
  }

  // ── Results ─────────────────────────────────────────────────────────────────

  async results(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const quiz = await this.findVisible(rs, id);
    await this.attempts.finalizeExpired({ quizId: id });
    const [questions, attempts, roster] = await Promise.all([
      this.prisma.quizQuestion.findMany({ where: { quizId: id }, select: { id: true, position: true, type: true, text: true, marks: true }, orderBy: { position: 'asc' } }),
      this.prisma.quizAttempt.findMany({
        where: { quizId: id },
        select: {
          id: true,
          studentId: true,
          attemptNumber: true,
          status: true,
          startedAt: true,
          submittedAt: true,
          autoSubmitted: true,
          score: true,
          maxScore: true,
          pendingReview: true,
          answers: { select: { questionId: true, isCorrect: true, marksAwarded: true } },
        },
        orderBy: [{ attemptNumber: 'asc' }],
      }),
      this.prisma.enrollment.findMany({
        where: { sectionId: quiz.sectionId, academicYearId: quiz.academicYearId, status: 'ACTIVE', student: { deletedAt: null } },
        select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
        orderBy: [{ rollNumber: { sort: 'asc', nulls: 'last' } }, { student: { firstName: 'asc' } }],
      }),
    ]);
    // Students who attempted but have since left the section still appear.
    const rosterIds = new Set(roster.map((r) => r.student.id));
    const extraIds = [...new Set(attempts.map((a) => a.studentId))].filter((sid) => !rosterIds.has(sid));
    const extras = extraIds.length
      ? await this.prisma.student.findMany({ where: { id: { in: extraIds } }, select: { id: true, firstName: true, lastName: true, admissionNumber: true } })
      : [];
    const students = [...roster.map((r) => ({ ...r.student, rollNumber: r.rollNumber, inSection: true })), ...extras.map((s) => ({ ...s, rollNumber: null, inSection: false }))];

    const byStudent = new Map<string, typeof attempts>();
    for (const a of attempts) byStudent.set(a.studentId, [...(byStudent.get(a.studentId) ?? []), a]);
    const rows = students.map((s) => {
      const list = byStudent.get(s.id) ?? [];
      const submitted = list.filter((a) => a.status === 'SUBMITTED');
      const best = submitted.reduce<(typeof list)[number] | null>((b, a) => (!b || a.score!.toNumber() > b.score!.toNumber() ? a : b), null);
      return {
        student: s,
        attempts: list.map(({ answers: _answers, ...a }) => a),
        attemptsUsed: list.length,
        inProgress: list.some((a) => a.status === 'IN_PROGRESS'),
        best: best ? { attemptId: best.id, score: best.score, maxScore: best.maxScore, percentage: best.maxScore.toNumber() > 0 ? Math.round((best.score!.toNumber() / best.maxScore.toNumber()) * 10000) / 100 : 0 } : null,
        pendingReview: submitted.reduce((sum, a) => sum + a.pendingReview, 0),
      };
    });

    // Question statistics over each student's best attempt (one vote per student).
    const bestAttempts = rows.map((r) => r.best && attempts.find((a) => a.id === r.best!.attemptId)).filter((a): a is (typeof attempts)[number] => !!a);
    const questionStats = questions.map((q) => {
      const answers = bestAttempts.map((a) => a.answers.find((x) => x.questionId === q.id));
      const correct = answers.filter((a) => a?.isCorrect === true).length;
      const marks = answers.reduce((sum, a) => sum + Math.round((a?.marksAwarded?.toNumber() ?? 0) * 100), 0) / 100;
      return {
        questionId: q.id,
        position: q.position,
        type: q.type,
        text: q.text,
        marks: q.marks,
        answered: answers.filter((a) => a !== undefined).length,
        correct,
        correctRate: bestAttempts.length ? Math.round((correct / bestAttempts.length) * 10000) / 100 : null,
        averageMarks: bestAttempts.length ? Math.round((marks / bestAttempts.length) * 100) / 100 : null,
      };
    });
    const percentages = rows.filter((r) => r.best).map((r) => r.best!.percentage);
    return present({
      quiz: { id: quiz.id, title: quiz.title, status: quiz.status, closesAt: quiz.closesAt, maxAttempts: quiz.maxAttempts },
      summary: {
        students: students.length,
        attempted: percentages.length,
        averagePercentage: percentages.length ? Math.round((percentages.reduce((a, b) => a + b, 0) / percentages.length) * 100) / 100 : null,
        highestPercentage: percentages.length ? Math.max(...percentages) : null,
        pendingReview: rows.reduce((sum, r) => sum + r.pendingReview, 0),
      },
      rows,
      questions: questionStats,
    });
  }
}
