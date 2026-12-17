import { randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { QUIZ_GRACE_SECONDS, gradeAttempt, quizAvailability, shuffled, summarize, type GradedAnswer, type QuizOption } from '@school/shared';
import type { GradeAttemptInput, SaveAnswersInput } from '@school/validation';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { present } from '../../common/dates.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { AssessmentAccess } from './assessment.helpers.js';

const ATTEMPT_SUMMARY = {
  id: true,
  attemptNumber: true,
  status: true,
  startedAt: true,
  deadlineAt: true,
  submittedAt: true,
  autoSubmitted: true,
  score: true,
  maxScore: true,
  pendingReview: true,
} as const satisfies Prisma.QuizAttemptSelect;

const pct = (score: number, max: number) => (max > 0 ? Math.round((score / max) * 10000) / 100 : 0);
const NOT_LINKED = 'No student record is linked to your account. Ask the school office to link it.';

/**
 * Student side of quizzes (start, autosave, submit) plus attempt review and hand-marking for staff.
 * Correct answers never leave the server while an attempt can still change anything:
 * students see them only after the quiz has ended, and only if the quiz shows answers.
 * Deadlines are enforced on the server; late saves are refused and unfinished attempts are
 * submitted automatically with the answers saved before the deadline.
 */
@Injectable()
export class QuizAttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
  ) {}

  private quizWhere(rs: RecordScope): Prisma.QuizWhereInput {
    return { organizationId: rs.organizationId, campusId: { in: [...rs.campusIds] }, section: RecordScopeService.sectionWhere(rs) };
  }

  /** The student record linked to the signed-in account (self-service), with the current placement. */
  private async myStudent(viewer: Viewer) {
    const rs = await this.access.resolve(viewer);
    const student = await this.prisma.student.findFirst({
      where: { userId: viewer.userId, organizationId: rs.organizationId, deletedAt: null, campusId: { in: [...rs.campusIds] } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        admissionNumber: true,
        enrollments: {
          where: { status: 'ACTIVE', academicYear: { isCurrent: true } },
          select: { sectionId: true, academicYearId: true, section: { select: { name: true, schoolClass: { select: { name: true } } } } },
          take: 1,
        },
      },
    });
    return { rs, student };
  }

  private async requireStudent(viewer: Viewer) {
    const { rs, student } = await this.myStudent(viewer);
    if (!student) throw new NotFoundException(NOT_LINKED);
    return { rs, student };
  }

  // ── Automatic submission ────────────────────────────────────────────────────

  /** Grades and submits one open attempt. Returns false if it was already submitted (idempotent). */
  async finalize(attemptId: string, auto: boolean): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await tx.quizAttempt.findUnique({ where: { id: attemptId }, select: { id: true, status: true, quizId: true, deadlineAt: true } });
      if (!attempt || attempt.status !== 'IN_PROGRESS') return false;
      const [questions, answers] = await Promise.all([
        tx.quizQuestion.findMany({ where: { quizId: attempt.quizId }, select: { id: true, type: true, marks: true, correctOptionIds: true, acceptedAnswers: true } }),
        tx.quizAnswer.findMany({ where: { attemptId }, select: { id: true, questionId: true, selectedOptionIds: true, textAnswer: true } }),
      ]);
      const result = gradeAttempt(
        questions.map((q) => ({ ...q, marks: q.marks.toNumber() })),
        new Map(answers.map((a) => [a.questionId, a])),
      );
      const gradedBy = new Map(result.answers.map((g) => [g.questionId, g]));
      for (const a of answers) {
        const g = gradedBy.get(a.questionId);
        if (g) await tx.quizAnswer.update({ where: { id: a.id }, data: { isCorrect: g.isCorrect, marksAwarded: g.marksAwarded } });
      }
      const now = new Date();
      const done = await tx.quizAttempt.updateMany({
        where: { id: attemptId, status: 'IN_PROGRESS' },
        data: { status: 'SUBMITTED', submittedAt: auto && attempt.deadlineAt < now ? attempt.deadlineAt : now, autoSubmitted: auto, score: result.score, pendingReview: result.pendingReview },
      });
      return done.count > 0;
    });
  }

  /** Submits attempts whose deadline (plus the grace period) has passed. */
  async finalizeExpired(filter: { quizId?: string; studentId?: string }): Promise<number> {
    const cutoff = new Date(Date.now() - QUIZ_GRACE_SECONDS * 1000);
    const open = await this.prisma.quizAttempt.findMany({ where: { status: 'IN_PROGRESS', deadlineAt: { lt: cutoff }, ...filter }, select: { id: true } });
    let n = 0;
    for (const a of open) if (await this.finalize(a.id, true)) n++;
    return n;
  }

  /** Submits every open attempt of a quiz (used when a teacher closes it). */
  async finalizeOpen(filter: { quizId: string }, auto: boolean): Promise<number> {
    const open = await this.prisma.quizAttempt.findMany({ where: { status: 'IN_PROGRESS', ...filter }, select: { id: true } });
    let n = 0;
    for (const a of open) if (await this.finalize(a.id, auto)) n++;
    return n;
  }

  // ── Student self-service ────────────────────────────────────────────────────

  async my(viewer: Viewer) {
    const { rs, student } = await this.myStudent(viewer);
    if (!student) return { student: null, items: [] };
    await this.finalizeExpired({ studentId: student.id });
    const current = student.enrollments[0];
    const quizzes = await this.prisma.quiz.findMany({
      where: {
        organizationId: rs.organizationId,
        status: { in: ['PUBLISHED', 'CLOSED'] },
        OR: [...(current ? [{ sectionId: current.sectionId, academicYearId: current.academicYearId }] : []), { attempts: { some: { studentId: student.id } } }],
      },
      select: {
        id: true,
        title: true,
        instructions: true,
        status: true,
        opensAt: true,
        closesAt: true,
        timeLimitMinutes: true,
        maxAttempts: true,
        sectionId: true,
        subject: { select: { id: true, name: true, code: true } },
        _count: { select: { questions: true } },
        attempts: { where: { studentId: student.id }, select: ATTEMPT_SUMMARY, orderBy: { attemptNumber: 'asc' } },
      },
      orderBy: [{ closesAt: 'desc' }],
    });
    const totals = await this.prisma.quizQuestion.groupBy({ by: ['quizId'], where: { quizId: { in: quizzes.map((q) => q.id) } }, _sum: { marks: true } });
    const totalBy = new Map(totals.map((t) => [t.quizId, t._sum.marks?.toNumber() ?? 0]));
    const now = new Date();
    return present({
      student: {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        admissionNumber: student.admissionNumber,
        className: current?.section.schoolClass.name ?? null,
        sectionName: current?.section.name ?? null,
      },
      serverNow: now,
      items: quizzes.map(({ _count, attempts, sectionId, ...q }) => {
        const submitted = attempts.filter((a) => a.status === 'SUBMITTED');
        const best = submitted.reduce<(typeof attempts)[number] | null>((b, a) => (!b || a.score!.toNumber() > b.score!.toNumber() ? a : b), null);
        const availability = quizAvailability(q, now);
        return {
          ...q,
          availability,
          questions: _count.questions,
          totalMarks: totalBy.get(q.id) ?? 0,
          attempts,
          attemptsUsed: attempts.length,
          inProgressAttemptId: attempts.find((a) => a.status === 'IN_PROGRESS')?.id ?? null,
          canStart: availability === 'OPEN' && sectionId === current?.sectionId && (attempts.length < q.maxAttempts || attempts.some((a) => a.status === 'IN_PROGRESS')),
          best: best ? { score: best.score, maxScore: best.maxScore, percentage: pct(best.score!.toNumber(), best.maxScore.toNumber()) } : null,
        };
      }),
    });
  }

  async start(viewer: Viewer, quizId: string) {
    const { rs, student } = await this.requireStudent(viewer);
    const current = student.enrollments[0];
    const quiz = await this.prisma.quiz.findFirst({
      where: { id: quizId, organizationId: rs.organizationId, status: { in: ['PUBLISHED', 'CLOSED'] } },
      select: { id: true, status: true, opensAt: true, closesAt: true, timeLimitMinutes: true, maxAttempts: true, shuffleQuestions: true, sectionId: true, academicYearId: true },
    });
    if (!quiz || !current || current.sectionId !== quiz.sectionId || current.academicYearId !== quiz.academicYearId) throw new NotFoundException('Quiz not found.');
    await this.finalizeExpired({ quizId, studentId: student.id });
    const open = await this.prisma.quizAttempt.findFirst({ where: { quizId, studentId: student.id, status: 'IN_PROGRESS' }, select: { id: true } });
    if (open) return { attemptId: open.id, resumed: true };

    const availability = quizAvailability(quiz);
    if (availability === 'UPCOMING') throw new ConflictException('This quiz has not opened yet.');
    if (availability === 'ENDED') throw new ConflictException('This quiz has ended.');
    const used = await this.prisma.quizAttempt.count({ where: { quizId, studentId: student.id } });
    if (used >= quiz.maxAttempts) throw new ConflictException(`You have used all ${quiz.maxAttempts} attempt(s) for this quiz.`);

    const questions = await this.prisma.quizQuestion.findMany({ where: { quizId }, select: { id: true, marks: true }, orderBy: { position: 'asc' } });
    const ids = questions.map((q) => q.id);
    const now = new Date();
    const byLimit = quiz.timeLimitMinutes ? new Date(now.getTime() + quiz.timeLimitMinutes * 60_000) : quiz.closesAt;
    try {
      const attempt = await this.prisma.quizAttempt.create({
        data: {
          organizationId: rs.organizationId,
          quizId,
          studentId: student.id,
          attemptNumber: used + 1,
          questionOrder: quiz.shuffleQuestions ? shuffled(ids, () => randomInt(0, 2 ** 32) / 2 ** 32) : ids,
          startedAt: now,
          deadlineAt: byLimit < quiz.closesAt ? byLimit : quiz.closesAt,
          maxScore: questions.reduce((sum, q) => sum + Math.round(q.marks.toNumber() * 100), 0) / 100,
        },
        select: { id: true },
      });
      return { attemptId: attempt.id, resumed: false };
    } catch (e) {
      // A concurrent "start" won the race (one open attempt per student is enforced by a unique index).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.prisma.quizAttempt.findFirst({ where: { quizId, studentId: student.id, status: 'IN_PROGRESS' }, select: { id: true } });
        if (existing) return { attemptId: existing.id, resumed: true };
        throw new ConflictException('Please try again.');
      }
      throw e;
    }
  }

  private async ownOpenAttempt(viewer: Viewer, attemptId: string) {
    const { student } = await this.requireStudent(viewer);
    const attempt = await this.prisma.quizAttempt.findFirst({
      where: { id: attemptId, studentId: student.id },
      select: { id: true, quizId: true, status: true, deadlineAt: true },
    });
    if (!attempt) throw new NotFoundException('Attempt not found.');
    if (attempt.status !== 'IN_PROGRESS') throw new ConflictException('This attempt has already been submitted.');
    return attempt;
  }

  private expired(deadlineAt: Date) {
    return Date.now() > deadlineAt.getTime() + QUIZ_GRACE_SECONDS * 1000;
  }

  async save(viewer: Viewer, attemptId: string, input: SaveAnswersInput) {
    const attempt = await this.ownOpenAttempt(viewer, attemptId);
    if (this.expired(attempt.deadlineAt)) {
      await this.finalize(attempt.id, true);
      throw new ConflictException('Time is up. Your answers saved before the deadline have been submitted.');
    }
    const questions = await this.prisma.quizQuestion.findMany({ where: { quizId: attempt.quizId }, select: { id: true, position: true, type: true, options: true } });
    const byId = new Map(questions.map((q) => [q.id, q]));
    for (const a of input.answers) {
      const q = byId.get(a.questionId);
      if (!q) throw new BadRequestException('An answer refers to a question that is not in this quiz.');
      const label = `question ${q.position + 1}`;
      if (q.type === 'SHORT_ANSWER') {
        if (a.selectedOptionIds.length) throw new BadRequestException(`Type an answer for ${label}; it has no options.`);
        continue;
      }
      if (a.textAnswer) throw new BadRequestException(`Choose an option for ${label}.`);
      const optionIds = new Set((q.options as unknown as QuizOption[]).map((o) => o.id));
      if (a.selectedOptionIds.some((o) => !optionIds.has(o))) throw new BadRequestException(`An unknown option was chosen for ${label}.`);
      if (q.type !== 'MULTIPLE_CHOICE' && a.selectedOptionIds.length > 1) throw new BadRequestException(`Choose only one option for ${label}.`);
    }
    await this.prisma.$transaction(async (tx) => {
      for (const a of input.answers) {
        const data = { selectedOptionIds: [...new Set(a.selectedOptionIds)], textAnswer: a.textAnswer };
        await tx.quizAnswer.upsert({ where: { attemptId_questionId: { attemptId, questionId: a.questionId } }, create: { attemptId, questionId: a.questionId, ...data }, update: data });
      }
    });
    return { saved: input.answers.length, savedAt: new Date() };
  }

  async submit(viewer: Viewer, attemptId: string) {
    const attempt = await this.ownOpenAttempt(viewer, attemptId);
    await this.finalize(attempt.id, this.expired(attempt.deadlineAt));
    const after = await this.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, select: ATTEMPT_SUMMARY });
    return present({ ...after, percentage: pct(after.score!.toNumber(), after.maxScore.toNumber()) });
  }

  // ── Review (student after submitting, staff any time) ───────────────────────

  async get(viewer: Viewer, access: AccessContext, attemptId: string) {
    const rs = await this.access.resolve(viewer);
    const load = () =>
      this.prisma.quizAttempt.findFirst({
        where: { id: attemptId, organizationId: rs.organizationId },
        select: {
          ...ATTEMPT_SUMMARY,
          questionOrder: true,
          student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true, userId: true } },
          quiz: {
            select: {
              id: true,
              campusId: true,
              createdById: true,
              title: true,
              instructions: true,
              status: true,
              opensAt: true,
              closesAt: true,
              timeLimitMinutes: true,
              maxAttempts: true,
              showAnswers: true,
              subject: { select: { name: true } },
              section: { select: { name: true, schoolClass: { select: { name: true } } } },
            },
          },
          answers: { select: { questionId: true, selectedOptionIds: true, textAnswer: true, isCorrect: true, marksAwarded: true, gradedAt: true, gradedBy: { select: { firstName: true, lastName: true } } } },
        },
      });
    let attempt = await load();
    if (!attempt) throw new NotFoundException('Attempt not found.');
    const isOwn = attempt.student.userId === viewer.userId;
    if (!isOwn) {
      const visible = await this.prisma.quiz.count({ where: { AND: [{ id: attempt.quiz.id }, this.quizWhere(rs)] } });
      if (!visible) throw new NotFoundException('Attempt not found.');
    }
    if (attempt.status === 'IN_PROGRESS' && this.expired(attempt.deadlineAt)) {
      await this.finalize(attempt.id, true);
      attempt = (await load())!;
    }

    const questions = await this.prisma.quizQuestion.findMany({
      where: { quizId: attempt.quiz.id },
      select: { id: true, position: true, type: true, text: true, options: true, marks: true, correctOptionIds: true, acceptedAnswers: true, explanation: true },
      orderBy: { position: 'asc' },
    });
    const order = new Map(attempt.questionOrder.map((id, i) => [id, i]));
    if (order.size === questions.length) questions.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const answers = new Map(attempt.answers.map((a) => [a.questionId, a]));
    const availability = quizAvailability(attempt.quiz);
    const submitted = attempt.status === 'SUBMITTED';
    // Staff always see the key; students only after the quiz has ended and only if answers are shown.
    const revealKey = !isOwn || (attempt.quiz.showAnswers && availability === 'ENDED');
    const showMarks = submitted && revealKey;
    const canGrade =
      !isOwn &&
      submitted &&
      access.hasAtCampus('quizzes:edit', attempt.quiz.campusId) &&
      (rs.fullCampusIds.includes(attempt.quiz.campusId) || attempt.quiz.createdById === viewer.userId);
    const { quiz, student, answers: _answers, questionOrder: _order, ...summary } = attempt;

    return present({
      ...summary,
      score: submitted ? summary.score : null,
      percentage: submitted ? pct(summary.score!.toNumber(), summary.maxScore.toNumber()) : null,
      serverNow: new Date(),
      view: isOwn ? ('student' as const) : ('staff' as const),
      revealed: revealKey,
      canGrade,
      quiz: {
        id: quiz.id,
        title: quiz.title,
        instructions: quiz.instructions,
        status: quiz.status,
        closesAt: quiz.closesAt,
        timeLimitMinutes: quiz.timeLimitMinutes,
        showAnswers: quiz.showAnswers,
        availability,
        subjectName: quiz.subject.name,
        className: quiz.section.schoolClass.name,
        sectionName: quiz.section.name,
      },
      student: { id: student.id, firstName: student.firstName, lastName: student.lastName, admissionNumber: student.admissionNumber },
      questions: questions.map((q, i) => {
        const a = answers.get(q.id);
        return {
          id: q.id,
          number: i + 1,
          type: q.type,
          text: q.text,
          options: q.options as unknown as QuizOption[],
          marks: q.marks,
          response: a ? { selectedOptionIds: a.selectedOptionIds, textAnswer: a.textAnswer } : null,
          ...(showMarks
            ? { isCorrect: a ? a.isCorrect : false, marksAwarded: a ? a.marksAwarded : 0, gradedBy: a?.gradedBy ?? null, gradedAt: a?.gradedAt ?? null }
            : {}),
          ...(revealKey ? { correctOptionIds: q.correctOptionIds, acceptedAnswers: q.acceptedAnswers, explanation: q.explanation } : {}),
        };
      }),
    });
  }

  /** Teachers mark short answers by hand (objective questions are auto-graded and fixed). */
  async grade(viewer: Viewer, attemptId: string, input: GradeAttemptInput) {
    const rs = await this.access.resolve(viewer);
    const attempt = await this.prisma.quizAttempt.findFirst({
      where: { id: attemptId, organizationId: rs.organizationId, quiz: this.quizWhere(rs) },
      select: {
        id: true,
        status: true,
        maxScore: true,
        questionOrder: true,
        quiz: { select: { id: true, title: true, campusId: true, createdById: true } },
        student: { select: { firstName: true, lastName: true, userId: true } },
      },
    });
    if (!attempt || attempt.student.userId === viewer.userId) throw new NotFoundException('Attempt not found.');
    if (!rs.fullCampusIds.includes(attempt.quiz.campusId) && attempt.quiz.createdById !== viewer.userId) {
      throw new ForbiddenException('Only the quiz owner or campus staff can mark answers.');
    }
    if (attempt.status !== 'SUBMITTED') throw new ConflictException('Answers can be marked once the attempt is submitted.');
    const questions = await this.prisma.quizQuestion.findMany({
      where: { quizId: attempt.quiz.id },
      select: { id: true, position: true, type: true, marks: true, correctOptionIds: true, acceptedAnswers: true },
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    const existing = await this.prisma.quizAnswer.findMany({ where: { attemptId }, select: { id: true, questionId: true, isCorrect: true, marksAwarded: true } });
    const answerBy = new Map(existing.map((a) => [a.questionId, a]));
    // Number questions as this attempt shows them (the order may be shuffled per student).
    const numberOf = (q: { id: string; position: number }) => (attempt.questionOrder.indexOf(q.id) + 1 || q.position + 1);
    for (const g of input.grades) {
      const q = byId.get(g.questionId);
      if (!q) throw new BadRequestException('A mark refers to a question that is not in this quiz.');
      if (q.type !== 'SHORT_ANSWER') throw new BadRequestException(`Question ${numberOf(q)} is marked automatically.`);
      if (!answerBy.has(q.id)) throw new BadRequestException(`The student did not answer question ${numberOf(q)}.`);
      if (g.marksAwarded > q.marks.toNumber()) throw new BadRequestException(`Question ${numberOf(q)} is worth at most ${q.marks.toNumber()} marks.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      for (const g of input.grades) {
        const full = byId.get(g.questionId)!.marks.toNumber();
        await tx.quizAnswer.update({
          where: { id: answerBy.get(g.questionId)!.id },
          data: { marksAwarded: g.marksAwarded, isCorrect: g.marksAwarded >= full, gradedById: viewer.userId, gradedAt: now },
        });
      }
      const rows = await tx.quizAnswer.findMany({ where: { attemptId }, select: { questionId: true, isCorrect: true, marksAwarded: true } });
      const rowBy = new Map(rows.map((r) => [r.questionId, r]));
      const graded: GradedAnswer[] = questions.map((q) => {
        const r = rowBy.get(q.id);
        return r ? { questionId: q.id, isCorrect: r.isCorrect, marksAwarded: r.marksAwarded?.toNumber() ?? null } : { questionId: q.id, isCorrect: false, marksAwarded: 0 };
      });
      const totals = summarize(questions.map((q) => ({ ...q, marks: q.marks.toNumber() })), graded);
      await tx.quizAttempt.update({ where: { id: attemptId }, data: { score: totals.score, pendingReview: totals.pendingReview } });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'quizzes',
          entityType: 'QuizAttempt',
          entityId: attemptId,
          campusId: attempt.quiz.campusId,
          summary: `Marked ${input.grades.length} answer(s) for ${attempt.student.firstName} ${attempt.student.lastName} in quiz "${attempt.quiz.title}" (now ${totals.score}/${totals.maxScore})`,
        },
        tx,
      );
      return { score: totals.score, maxScore: totals.maxScore, percentage: totals.percentage, pendingReview: totals.pendingReview };
    });
  }
}
