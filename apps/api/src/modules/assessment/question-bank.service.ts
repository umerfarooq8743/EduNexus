import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { BankItemInput, BankListQuery, UpdateBankItemInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { present } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { AccessContext } from '../access/access-context.js';
import type { RecordScope, Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { AssessmentAccess } from './assessment.helpers.js';

export const BANK_ITEM_SELECT = {
  id: true,
  campusId: true,
  subjectId: true,
  classId: true,
  type: true,
  difficulty: true,
  text: true,
  options: true,
  correctOptionIds: true,
  acceptedAnswers: true,
  marks: true,
  explanation: true,
  createdById: true,
  createdAt: true,
  campus: { select: { id: true, name: true } },
  subject: { select: { id: true, name: true, code: true } },
  schoolClass: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.QuestionBankItemSelect;

type BankRow = Prisma.QuestionBankItemGetPayload<{ select: typeof BANK_ITEM_SELECT }>;

/**
 * Reusable questions per campus and subject. Teachers work with subjects they teach (current year);
 * full-campus staff with every subject. Items are archived, never hard-deleted, because quizzes
 * keep a reference to the item they were copied from.
 */
@Injectable()
export class QuestionBankService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
  ) {}

  /** Subjects the viewer may use per campus: null = every subject (full campus access). */
  private async subjectsByCampus(rs: RecordScope, userId: string): Promise<Map<string, Set<string> | null>> {
    const out = new Map<string, Set<string> | null>();
    for (const c of rs.fullCampusIds) out.set(c, null);
    const limited = rs.campusIds.filter((c) => !rs.fullCampusIds.includes(c));
    if (limited.length) {
      const taught = await this.prisma.teachingAssignment.findMany({
        where: { teacherId: userId, campusId: { in: limited }, subjectId: { not: null }, academicYear: { isCurrent: true } },
        select: { campusId: true, subjectId: true },
      });
      for (const t of taught) {
        const set = (out.get(t.campusId) as Set<string> | undefined) ?? new Set<string>();
        set.add(t.subjectId!);
        out.set(t.campusId, set);
      }
    }
    return out;
  }

  private visibleWhere(rs: RecordScope, allowed: Map<string, Set<string> | null>): Prisma.QuestionBankItemWhereInput {
    const or: Prisma.QuestionBankItemWhereInput[] = [];
    for (const [campusId, subjects] of allowed) {
      or.push(subjects === null ? { campusId } : { campusId, subjectId: { in: [...subjects] } });
    }
    return { organizationId: rs.organizationId, isActive: true, OR: or.length ? or : [{ id: '00000000-0000-0000-0000-000000000000' }] };
  }

  private canManage(rs: RecordScope, viewer: Viewer, item: { campusId: string; createdById: string }) {
    return rs.fullCampusIds.includes(item.campusId) || item.createdById === viewer.userId;
  }

  async list(viewer: Viewer, q: BankListQuery) {
    const rs = await this.access.resolve(viewer);
    const allowed = await this.subjectsByCampus(rs, viewer.userId);
    const where: Prisma.QuestionBankItemWhereInput = {
      AND: [
        this.visibleWhere(rs, allowed),
        q.subjectId ? { subjectId: q.subjectId } : {},
        q.classId ? { OR: [{ classId: q.classId }, { classId: null }] } : {},
        q.type ? { type: q.type } : {},
        q.difficulty ? { difficulty: q.difficulty } : {},
        q.search ? { text: { contains: q.search, mode: 'insensitive' as const } } : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.questionBankItem.findMany({ where, select: BANK_ITEM_SELECT, orderBy: orderByFor(q, ['createdAt', 'difficulty', 'type'], [{ createdAt: 'desc' }]), ...pageArgs(q) }),
      this.prisma.questionBankItem.count({ where }),
    ]);
    return paginated(present(items.map((i) => ({ ...i, canManage: this.canManage(rs, viewer, i) }))), total, q);
  }

  private async findVisible(rs: RecordScope, viewer: Viewer, id: string): Promise<BankRow> {
    const allowed = await this.subjectsByCampus(rs, viewer.userId);
    const item = await this.prisma.questionBankItem.findFirst({ where: { AND: [{ id }, this.visibleWhere(rs, allowed)] }, select: BANK_ITEM_SELECT });
    if (!item) throw new NotFoundException('Question not found.');
    return item;
  }

  /** Subject and class must exist at the campus, and teachers must teach the subject there. */
  private async assertTarget(rs: RecordScope, viewer: Viewer, campusId: string, subjectId: string, classId: string | null) {
    const allowed = await this.subjectsByCampus(rs, viewer.userId);
    if (!allowed.has(campusId)) throw new ForbiddenException('You cannot add questions at this campus.');
    const subjects = allowed.get(campusId);
    if (subjects && !subjects.has(subjectId)) throw new ForbiddenException('You can only add questions for subjects you teach.');
    const subject = await this.prisma.subject.findFirst({ where: { id: subjectId, organizationId: rs.organizationId }, select: { id: true } });
    if (!subject) throw new BadRequestException('Subject not found.');
    if (classId) {
      const cls = await this.prisma.schoolClass.findFirst({ where: { id: classId, campusId }, select: { id: true } });
      if (!cls) throw new BadRequestException('Class not found at this campus.');
    }
  }

  private data(input: UpdateBankItemInput) {
    return {
      subjectId: input.subjectId,
      classId: input.classId,
      type: input.type,
      difficulty: input.difficulty,
      text: input.text,
      options: input.options as Prisma.InputJsonValue,
      correctOptionIds: input.correctOptionIds,
      acceptedAnswers: input.acceptedAnswers,
      marks: input.marks,
      explanation: input.explanation,
    };
  }

  async create(viewer: Viewer, access: AccessContext, input: BankItemInput) {
    const rs = await this.access.resolve(viewer);
    if (!access.hasAtCampus('quizzes:create', input.campusId)) throw new ForbiddenException('You cannot add questions at this campus.');
    await this.assertTarget(rs, viewer, input.campusId, input.subjectId, input.classId);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.questionBankItem.create({
        data: { organizationId: rs.organizationId, campusId: input.campusId, createdById: viewer.userId, ...this.data(input) },
        select: BANK_ITEM_SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'quizzes', entityType: 'QuestionBankItem', entityId: item.id, campusId: item.campusId, summary: `Question added to the ${item.subject.name} bank` },
        tx,
      );
      return present({ ...item, canManage: true });
    });
  }

  async update(viewer: Viewer, id: string, input: UpdateBankItemInput) {
    const rs = await this.access.resolve(viewer);
    const item = await this.findVisible(rs, viewer, id);
    if (!this.canManage(rs, viewer, item)) throw new ForbiddenException('You can only change questions you wrote.');
    await this.assertTarget(rs, viewer, item.campusId, input.subjectId, input.classId);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.questionBankItem.update({ where: { id }, data: this.data(input), select: BANK_ITEM_SELECT });
      await this.audit.record(
        { action: 'UPDATE', module: 'quizzes', entityType: 'QuestionBankItem', entityId: id, campusId: item.campusId, summary: `Question updated in the ${after.subject.name} bank` },
        tx,
      );
      return present({ ...after, canManage: true });
    });
  }

  async archive(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const item = await this.findVisible(rs, viewer, id);
    if (!this.canManage(rs, viewer, item)) throw new ForbiddenException('You can only remove questions you wrote.');
    await this.prisma.$transaction(async (tx) => {
      await tx.questionBankItem.update({ where: { id }, data: { isActive: false } });
      await this.audit.record(
        { action: 'DELETE', module: 'quizzes', entityType: 'QuestionBankItem', entityId: id, campusId: item.campusId, summary: `Question removed from the ${item.subject.name} bank (archived; quizzes keep their copies)` },
        tx,
      );
    });
  }

  /** Active bank items usable in a quiz at this campus and subject (and the quiz's class). */
  async itemsForQuiz(rs: RecordScope, viewer: Viewer, ids: string[], quiz: { campusId: string; subjectId: string; classId: string }) {
    const allowed = await this.subjectsByCampus(rs, viewer.userId);
    const items = await this.prisma.questionBankItem.findMany({
      where: { AND: [{ id: { in: ids } }, this.visibleWhere(rs, allowed)], campusId: quiz.campusId, subjectId: quiz.subjectId, OR: [{ classId: null }, { classId: quiz.classId }] },
      select: BANK_ITEM_SELECT,
    });
    if (items.length !== ids.length) throw new BadRequestException('Some questions are not available for this quiz’s campus, subject and class.');
    const order = new Map(ids.map((id, i) => [id, i]));
    return items.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }
}
