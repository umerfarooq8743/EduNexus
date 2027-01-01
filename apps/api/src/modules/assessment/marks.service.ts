import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MarkSheetListQuery, ReopenMarkSheetInput, ReviewMarkSheetInput, SaveMarksInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { fromDateOnly, present } from '../../common/dates.js';
import type { AccessContext } from '../access/access-context.js';
import type { RecordScope, Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { ModuleApprovalsService, type ModuleDecision } from '../workflows/module-approvals.service.js';
import { AssessmentAccess, rosterWhere, type ExamSummary } from './assessment.helpers.js';

const PAPER_DETAIL_SELECT = {
  id: true,
  examId: true,
  classId: true,
  subjectId: true,
  campusId: true,
  paperDate: true,
  maxMarks: true,
  passMarks: true,
  schoolClass: { select: { id: true, name: true, gradeLevel: true } },
  subject: { select: { id: true, name: true, code: true } },
} as const satisfies Prisma.ExamPaperSelect;

const SHEET_SELECT = {
  id: true,
  status: true,
  submittedById: true,
  submittedAt: true,
  reviewedAt: true,
  reviewNote: true,
  submittedBy: { select: { id: true, firstName: true, lastName: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.MarkSheetSelect;

type Paper = Prisma.ExamPaperGetPayload<{ select: typeof PAPER_DETAIL_SELECT }>;

/** What a review needs to know about a sheet, whichever way it is reviewed. */
interface ReviewTarget {
  id: string;
  campusId: string;
  /** e.g. "Mid-term: Mathematics marks for Grade 5 A". */
  label: string;
}

const sheetLabel = (examName: string, subjectName: string, className: string, sectionName: string) => `${examName}: ${subjectName} marks for ${className} ${sectionName}`;

interface SheetContext {
  exam: ExamSummary;
  paper: Paper;
  section: { id: string; name: string; campusId: string; classId: string };
  rs: RecordScope;
  today: string;
}

@Injectable()
export class MarksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
    private readonly approvals: ModuleApprovalsService,
  ) {
    // When the organization attaches a workflow to mark sheets, its last step approves the sheet here and a rejection
    // returns it for changes. A submitted sheet can't be withdrawn, so its approval request can't be cancelled either.
    approvals.register('MARK_SHEET', {
      noun: 'mark sheet',
      approve: async (tx, d) => void (await this.applyReview(tx, await this.submittedSheet(tx, d), d.userId, { decision: 'APPROVE', note: d.note }, ` through ${d.request.number}`)),
      reject: async (tx, d) => void (await this.applyReview(tx, await this.submittedSheet(tx, d), d.userId, { decision: 'RETURN', note: d.note }, ` through ${d.request.number}`)),
    });
  }

  /** Load paper, exam and section and check the viewer can see this sheet. */
  private async context(viewer: Viewer, paperId: string, sectionId: string): Promise<SheetContext> {
    const rs = await this.access.resolve(viewer);
    const paper = await this.prisma.examPaper.findFirst({
      where: { id: paperId, organizationId: rs.organizationId, campusId: { in: [...rs.campusIds] } },
      select: PAPER_DETAIL_SELECT,
    });
    if (!paper) throw new NotFoundException('Paper not found.');
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, paper.examId);
    const section = await this.prisma.section.findFirst({
      where: { id: sectionId, classId: paper.classId, campusId: paper.campusId },
      select: { id: true, name: true, campusId: true, classId: true },
    });
    if (!section) throw new NotFoundException('Section not found for this paper.');
    if (!(await this.access.teaches(rs, viewer.userId, section, paper.subjectId, exam.academicYearId))) {
      // Not their subject: hide the sheet entirely rather than reveal it exists.
      throw new NotFoundException('Mark sheet not found.');
    }
    return { exam, paper, section, rs, today: await this.access.today(rs.organizationId) };
  }

  private roster(ctx: SheetContext) {
    return this.prisma.enrollment.findMany({
      where: rosterWhere(ctx.section.id, ctx.exam),
      select: {
        rollNumber: true,
        student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true, status: true } },
      },
      orderBy: [{ rollNumber: { sort: 'asc', nulls: 'last' } }, { student: { firstName: 'asc' } }],
    });
  }

  private lockReason(ctx: SheetContext, status: string | undefined): string | null {
    if (ctx.exam.status === 'DRAFT') return 'The exam is still a draft. Marks entry opens once it is scheduled.';
    if (ctx.exam.status === 'PUBLISHED') return 'Results are published. Marks are locked.';
    if (ctx.paper.paperDate && fromDateOnly(ctx.paper.paperDate) > ctx.today) return 'Marks can be entered once the paper has been held.';
    if (status === 'SUBMITTED') return 'Submitted for approval.';
    if (status === 'APPROVED') return 'Approved. Ask an approver to reopen it for changes.';
    return null;
  }

  /** Every paper × section the viewer may work on for an exam, with progress. */
  async sheets(viewer: Viewer, access: AccessContext, q: MarkSheetListQuery) {
    const rs = await this.access.resolve(viewer);
    const exam = await this.access.examInScope(rs.organizationId, rs.campusIds, q.examId);
    const papers = await this.prisma.examPaper.findMany({
      where: { examId: exam.id },
      select: PAPER_DETAIL_SELECT,
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { subject: { name: 'asc' } }],
    });
    const full = rs.fullCampusIds.includes(exam.campusId);
    const sections = await this.prisma.section.findMany({
      where: { classId: { in: [...new Set(papers.map((p) => p.classId))] }, campusId: exam.campusId, isActive: true },
      select: { id: true, name: true, classId: true },
      orderBy: { name: 'asc' },
    });
    const taught = full
      ? null
      : await this.prisma.teachingAssignment.findMany({
          where: { teacherId: viewer.userId, academicYearId: exam.academicYearId, sectionId: { in: sections.map((s) => s.id) } },
          select: { sectionId: true, subjectId: true },
        });
    const canTeach = (sectionId: string, subjectId: string) => full || !!taught?.some((t) => t.sectionId === sectionId && t.subjectId === subjectId);

    const [sheets, enrolled, marked] = await Promise.all([
      this.prisma.markSheet.findMany({ where: { paper: { examId: exam.id } }, select: { ...SHEET_SELECT, paperId: true, sectionId: true } }),
      this.prisma.enrollment.groupBy({
        by: ['sectionId'],
        where: rosterWhere({ in: sections.map((s) => s.id) }, exam),
        _count: { _all: true },
      }),
      this.prisma.mark.groupBy({ by: ['markSheetId'], where: { paper: { examId: exam.id } }, _count: { _all: true } }),
    ]);
    const enrolledBy = new Map(enrolled.map((e) => [e.sectionId, e._count._all]));
    const markedBy = new Map(marked.map((m) => [m.markSheetId, m._count._all]));
    const canApprove = access.hasAtCampus('marks:approve', exam.campusId);
    const links = await this.approvals.links(this.prisma, 'MARK_SHEET', sheets.map((s) => s.id));

    const items = papers.flatMap((paper) =>
      sections
        .filter((s) => s.classId === paper.classId && canTeach(s.id, paper.subjectId))
        .map((section) => {
          const sheet = sheets.find((x) => x.paperId === paper.id && x.sectionId === section.id);
          const workflow = (sheet && links.get(sheet.id)) ?? null;
          return {
            paperId: paper.id,
            sectionId: section.id,
            className: paper.schoolClass.name,
            sectionName: section.name,
            subject: paper.subject,
            paperDate: paper.paperDate,
            maxMarks: paper.maxMarks,
            status: sheet?.status ?? null,
            enrolled: enrolledBy.get(section.id) ?? 0,
            marked: sheet ? (markedBy.get(sheet.id) ?? 0) : 0,
            submittedBy: sheet?.submittedBy ?? null,
            reviewedBy: sheet?.reviewedBy ?? null,
            reviewNote: sheet?.reviewNote ?? null,
            // While a workflow decides the sheet, it is approved there, not here.
            canReview: canApprove && sheet?.status === 'SUBMITTED' && sheet.submittedById !== viewer.userId && workflow?.status !== 'PENDING',
            workflow,
          };
        }),
    );
    return present({ exam: { id: exam.id, name: exam.name, status: exam.status, campusId: exam.campusId }, items });
  }

  async sheet(viewer: Viewer, access: AccessContext, paperId: string, sectionId: string) {
    const ctx = await this.context(viewer, paperId, sectionId);
    const [sheet, roster] = await Promise.all([
      this.prisma.markSheet.findUnique({ where: { paperId_sectionId: { paperId, sectionId } }, select: SHEET_SELECT }),
      this.roster(ctx),
    ]);
    const workflow = sheet ? await this.approvals.link(this.prisma, 'MARK_SHEET', sheet.id) : null;
    const marks = await this.prisma.mark.findMany({
      where: { paperId, studentId: { in: roster.map((r) => r.student.id) } },
      select: { studentId: true, marksObtained: true, isAbsent: true, remarks: true, updatedAt: true },
    });
    const byStudent = new Map(marks.map((m) => [m.studentId, m]));
    const locked = this.lockReason(ctx, sheet?.status);
    const canApprove = access.hasAtCampus('marks:approve', ctx.paper.campusId);
    return present({
      exam: { id: ctx.exam.id, name: ctx.exam.name, status: ctx.exam.status },
      paper: ctx.paper,
      section: ctx.section,
      sheet: sheet ?? { id: null, status: null, submittedBy: null, submittedAt: null, reviewedBy: null, reviewedAt: null, reviewNote: null, submittedById: null },
      lockedReason: locked,
      canEdit: locked === null,
      canSubmit: locked === null && roster.length > 0,
      canReview: canApprove && sheet?.status === 'SUBMITTED' && sheet.submittedById !== viewer.userId && ctx.exam.status === 'SCHEDULED' && workflow?.status !== 'PENDING',
      canReopen: canApprove && sheet?.status === 'APPROVED' && ctx.exam.status === 'SCHEDULED',
      workflow,
      students: roster.map((r) => ({ ...r.student, rollNumber: r.rollNumber, mark: byStudent.get(r.student.id) ?? null })),
    });
  }

  async save(viewer: Viewer, paperId: string, sectionId: string, input: SaveMarksInput) {
    const ctx = await this.context(viewer, paperId, sectionId);
    const existing = await this.prisma.markSheet.findUnique({ where: { paperId_sectionId: { paperId, sectionId } }, select: { id: true, status: true } });
    const locked = this.lockReason(ctx, existing?.status);
    if (locked) throw new ConflictException(locked);
    const roster = new Set((await this.roster(ctx)).map((r) => r.student.id));
    const outsiders = input.records.filter((r) => !roster.has(r.studentId));
    if (outsiders.length) throw new BadRequestException(`${outsiders.length} student(s) are not in this section for the exam.`);
    const max = Number(ctx.paper.maxMarks);
    const over = input.records.find((r) => r.marksObtained !== null && r.marksObtained > max);
    if (over) throw new BadRequestException(`Marks cannot exceed the maximum of ${max}.`);

    return this.prisma.$transaction(async (tx) => {
      const sheet = await tx.markSheet.upsert({
        where: { paperId_sectionId: { paperId, sectionId } },
        create: { organizationId: ctx.rs.organizationId, campusId: ctx.paper.campusId, paperId, sectionId },
        update: {},
        select: { id: true, status: true },
      });
      // Re-check inside the transaction: someone may have submitted meanwhile.
      if (sheet.status !== 'DRAFT') throw new ConflictException('This mark sheet was submitted meanwhile. Reload to see its status.');
      let saved = 0;
      let cleared = 0;
      for (const r of input.records) {
        if (r.marksObtained === null && !r.isAbsent) {
          cleared += (await tx.mark.deleteMany({ where: { paperId, studentId: r.studentId } })).count;
          continue;
        }
        await tx.mark.upsert({
          where: { paperId_studentId: { paperId, studentId: r.studentId } },
          create: {
            organizationId: ctx.rs.organizationId,
            markSheetId: sheet.id,
            paperId,
            studentId: r.studentId,
            marksObtained: r.isAbsent ? null : r.marksObtained,
            isAbsent: r.isAbsent,
            remarks: r.remarks,
            enteredById: viewer.userId,
          },
          update: { markSheetId: sheet.id, marksObtained: r.isAbsent ? null : r.marksObtained, isAbsent: r.isAbsent, remarks: r.remarks, enteredById: viewer.userId },
        });
        saved++;
      }
      await this.audit.record(
        {
          action: 'MARKS_SAVED',
          module: 'marks',
          entityType: 'MarkSheet',
          entityId: sheet.id,
          campusId: ctx.paper.campusId,
          summary: `${ctx.exam.name}: ${ctx.paper.subject.name} marks saved for ${ctx.paper.schoolClass.name} ${ctx.section.name} (${saved} saved, ${cleared} cleared)`,
        },
        tx,
      );
      return { saved, cleared };
    });
  }

  async submit(viewer: Viewer, paperId: string, sectionId: string) {
    const ctx = await this.context(viewer, paperId, sectionId);
    const sheet = await this.prisma.markSheet.findUnique({ where: { paperId_sectionId: { paperId, sectionId } }, select: { id: true, status: true } });
    const locked = this.lockReason(ctx, sheet?.status);
    if (locked) throw new ConflictException(locked);
    if (!sheet) throw new BadRequestException('Enter marks before submitting.');
    const roster = await this.roster(ctx);
    const marked = await this.prisma.mark.count({ where: { paperId, studentId: { in: roster.map((r) => r.student.id) } } });
    const missing = roster.length - marked;
    if (missing > 0) throw new BadRequestException(`${missing} student(s) have no marks yet. Enter marks or mark them absent.`);
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.markSheet.updateMany({
        where: { id: sheet.id, status: 'DRAFT' },
        data: { status: 'SUBMITTED', submittedById: viewer.userId, submittedAt: new Date(), reviewedById: null, reviewedAt: null, reviewNote: null },
      });
      if (!count) throw new ConflictException('This mark sheet was already submitted.');
      await this.audit.record(
        {
          action: 'SUBMIT',
          module: 'marks',
          entityType: 'MarkSheet',
          entityId: sheet.id,
          campusId: ctx.paper.campusId,
          summary: `${ctx.exam.name}: ${ctx.paper.subject.name} marks submitted for ${ctx.paper.schoolClass.name} ${ctx.section.name}`,
        },
        tx,
      );
      // Each submission is approved on its own: a sheet returned for changes opens a new request when submitted again.
      const requestId = await this.approvals.start(tx, {
        module: 'MARK_SHEET',
        organizationId: ctx.rs.organizationId,
        campusId: ctx.paper.campusId,
        recordId: sheet.id,
        requestedById: viewer.userId,
        title: sheetLabel(ctx.exam.name, ctx.paper.subject.name, ctx.paper.schoolClass.name, ctx.section.name),
        details: `${roster.length} student(s)`,
      });
      return requestId;
    });
    this.approvals.announce(done);
    return { status: 'SUBMITTED' as const };
  }

  private assertApprover(access: AccessContext, ctx: SheetContext) {
    if (!access.hasAtCampus('marks:approve', ctx.paper.campusId)) throw new ForbiddenException('You cannot approve marks at this campus.');
    if (ctx.exam.status !== 'SCHEDULED') throw new ConflictException('Mark sheets can only be reviewed while the exam is scheduled.');
  }

  async review(viewer: Viewer, access: AccessContext, paperId: string, sectionId: string, input: ReviewMarkSheetInput) {
    const ctx = await this.context(viewer, paperId, sectionId);
    this.assertApprover(access, ctx);
    const sheet = await this.prisma.markSheet.findUnique({ where: { paperId_sectionId: { paperId, sectionId } }, select: { id: true, status: true, submittedById: true } });
    if (!sheet || sheet.status !== 'SUBMITTED') throw new ConflictException('Only submitted mark sheets can be reviewed.');
    if (sheet.submittedById === viewer.userId) throw new ForbiddenException('You cannot review marks you submitted yourself.');
    await this.approvals.assertNotRouted(this.prisma, 'MARK_SHEET', sheet.id);
    const target = { id: sheet.id, campusId: ctx.paper.campusId, label: sheetLabel(ctx.exam.name, ctx.paper.subject.name, ctx.paper.schoolClass.name, ctx.section.name) };
    return this.prisma.$transaction((tx) => this.applyReview(tx, target, viewer.userId, input));
  }

  private async applyReview(tx: Prisma.TransactionClient, sheet: ReviewTarget, userId: string, input: ReviewMarkSheetInput, via = '') {
    const status = input.decision === 'APPROVE' ? ('APPROVED' as const) : ('DRAFT' as const);
    const { count } = await tx.markSheet.updateMany({
      where: { id: sheet.id, status: 'SUBMITTED' },
      data: { status, reviewedById: userId, reviewedAt: new Date(), reviewNote: input.note },
    });
    if (!count) throw new ConflictException('This mark sheet was already reviewed.');
    await this.audit.record(
      {
        action: input.decision === 'APPROVE' ? 'APPROVE' : 'RETURN',
        module: 'marks',
        entityType: 'MarkSheet',
        entityId: sheet.id,
        campusId: sheet.campusId,
        summary: `${sheet.label} ${input.decision === 'APPROVE' ? 'approved' : 'returned for changes'}${via}${input.note ? ` — ${input.note}` : ''}`,
      },
      tx,
    );
    return { status };
  }

  /**
   * The sheet a workflow is finishing (its row is already locked), with the module's own review rules: still submitted,
   * its exam still scheduled, and never reviewed by the person who submitted it.
   */
  private async submittedSheet(tx: Prisma.TransactionClient, d: ModuleDecision): Promise<ReviewTarget> {
    const s = await tx.markSheet.findUniqueOrThrow({
      where: { id: d.recordId },
      select: {
        id: true,
        status: true,
        campusId: true,
        submittedById: true,
        section: { select: { name: true } },
        paper: { select: { subject: { select: { name: true } }, schoolClass: { select: { name: true } }, exam: { select: { name: true, status: true } } } },
      },
    });
    if (s.paper.exam.status !== 'SCHEDULED') throw new ConflictException('Mark sheets can only be reviewed while the exam is scheduled.');
    if (s.status !== 'SUBMITTED') throw new ConflictException('Only submitted mark sheets can be reviewed.');
    if (s.submittedById === d.userId) throw new ForbiddenException('You cannot review marks you submitted yourself.');
    return { id: s.id, campusId: s.campusId, label: sheetLabel(s.paper.exam.name, s.paper.subject.name, s.paper.schoolClass.name, s.section.name) };
  }

  async reopen(viewer: Viewer, access: AccessContext, paperId: string, sectionId: string, input: ReopenMarkSheetInput) {
    const ctx = await this.context(viewer, paperId, sectionId);
    this.assertApprover(access, ctx);
    const sheet = await this.prisma.markSheet.findUnique({ where: { paperId_sectionId: { paperId, sectionId } }, select: { id: true, status: true } });
    if (!sheet || sheet.status !== 'APPROVED') throw new ConflictException('Only approved mark sheets can be reopened.');
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.markSheet.updateMany({
        where: { id: sheet.id, status: 'APPROVED' },
        data: { status: 'DRAFT', reviewedById: viewer.userId, reviewedAt: new Date(), reviewNote: input.note },
      });
      if (!count) throw new ConflictException('This mark sheet was changed meanwhile.');
      await this.audit.record(
        {
          action: 'REOPEN',
          module: 'marks',
          entityType: 'MarkSheet',
          entityId: sheet.id,
          campusId: ctx.paper.campusId,
          summary: `${ctx.exam.name}: ${ctx.paper.subject.name} marks for ${ctx.paper.schoolClass.name} ${ctx.section.name} reopened — ${input.note}`,
        },
        tx,
      );
      return { status: 'DRAFT' as const };
    });
  }
}
