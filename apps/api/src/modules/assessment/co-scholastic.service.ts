import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { missingCoScholasticGrades, removedGrades, type CoScholasticGradeOption } from '@school/shared';
import type { CoScholasticAreaInput, CoScholasticAreaListQuery, ReopenMarkSheetInput, ReviewMarkSheetInput, SaveCoScholasticInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { present } from '../../common/dates.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import type { RecordScope, Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { AssessmentAccess, rosterWhere } from './assessment.helpers.js';

const AREA_SELECT = { id: true, name: true, description: true, grades: true, sortOrder: true, isActive: true, updatedAt: true } as const satisfies Prisma.CoScholasticAreaSelect;
type AreaRow = Prisma.CoScholasticAreaGetPayload<{ select: typeof AREA_SELECT }>;
const area = (a: AreaRow) => ({ ...a, grades: a.grades as unknown as CoScholasticGradeOption[] });

const TERM_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  name: true,
  status: true,
  exams: { select: { exam: { select: { id: true, startDate: true, endDate: true } } } },
} as const satisfies Prisma.TermResultSelect;
type Term = Prisma.TermResultGetPayload<{ select: typeof TERM_SELECT }>;

const PERSON = { select: { id: true, firstName: true, lastName: true } } as const;
const SHEET_SELECT = {
  id: true,
  status: true,
  submittedById: true,
  submittedAt: true,
  reviewedAt: true,
  reviewNote: true,
  submittedBy: PERSON,
  reviewedBy: PERSON,
} as const satisfies Prisma.CoScholasticSheetSelect;

interface SheetContext {
  rs: RecordScope;
  term: Term;
  section: { id: string; name: string; campusId: string; classId: string; schoolClass: { name: string } };
  window: { academicYearId: string; startDate: Date; endDate: Date };
}

/** The dates the term result covers: from its first exam's start to its last exam's end. */
function termWindow(term: Term) {
  const starts = term.exams.map((e) => e.exam.startDate.getTime());
  const ends = term.exams.map((e) => e.exam.endDate.getTime());
  return { academicYearId: term.academicYearId, startDate: new Date(Math.min(...starts)), endDate: new Date(Math.max(...ends)) };
}

/**
 * Co-scholastic grades (conduct, sports, art…). Areas and their grade scales are set up once per organization
 * (`exams:configure`, organization-wide). Grades are entered per term result and section, by the section's teachers
 * or anyone with full campus access, and go DRAFT → SUBMITTED → APPROVED like a mark sheet (`marks:approve`).
 * Publishing the term result freezes them (service checks plus database triggers). They never count towards a percentage.
 */
@Injectable()
export class CoScholasticService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
  ) {}

  // ── Areas ──────────────────────────────────────────────────────────────────

  async listAreas(scope: DataScope, q: CoScholasticAreaListQuery) {
    const rows = await this.prisma.coScholasticArea.findMany({
      where: { organizationId: scope.organizationId, ...(q.includeInactive ? {} : { isActive: true }) },
      select: { ...AREA_SELECT, _count: { select: { entries: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(({ _count, ...a }) => ({ ...area(a), inUse: _count.entries > 0 }));
  }

  async createArea(scope: DataScope, input: CoScholasticAreaInput) {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.coScholasticArea.create({
        data: { ...input, grades: input.grades, organizationId: scope.organizationId },
        select: AREA_SELECT,
      });
      await this.audit.record(
        { action: 'CREATE', module: 'exams', entityType: 'CoScholasticArea', entityId: created.id, summary: `Created co-scholastic area ${created.name} (${input.grades.map((g) => g.grade).join(', ')})`, after: input },
        tx,
      );
      return area(created);
    });
  }

  async updateArea(scope: DataScope, id: string, input: CoScholasticAreaInput) {
    const before = await this.prisma.coScholasticArea.findFirst({ where: { id, organizationId: scope.organizationId }, select: AREA_SELECT });
    if (!before) throw new NotFoundException('Co-scholastic area not found.');
    const removed = removedGrades(area(before).grades, input.grades);
    if (removed.length) {
      const used = await this.prisma.coScholasticGrade.findFirst({ where: { areaId: id, grade: { in: removed } }, select: { grade: true } });
      if (used) throw new ConflictException(`Grade ${used.grade} has already been given in ${before.name}, so it can't be removed. You can rename its descriptor.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.coScholasticArea.update({ where: { id }, data: { ...input, grades: input.grades }, select: AREA_SELECT });
      await this.audit.record(
        { action: 'UPDATE', module: 'exams', entityType: 'CoScholasticArea', entityId: id, summary: `Updated co-scholastic area ${after.name}`, before: area(before), after: area(after) },
        tx,
      );
      return area(after);
    });
  }

  async removeArea(scope: DataScope, id: string) {
    const found = await this.prisma.coScholasticArea.findFirst({ where: { id, organizationId: scope.organizationId }, select: { id: true, name: true, _count: { select: { entries: true } } } });
    if (!found) throw new NotFoundException('Co-scholastic area not found.');
    if (found._count.entries) throw new ConflictException(`Grades have been given in ${found.name}. Deactivate it instead.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.coScholasticArea.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'exams', entityType: 'CoScholasticArea', entityId: id, summary: `Deleted co-scholastic area ${found.name}` }, tx);
    });
  }

  private activeAreas(organizationId: string) {
    return this.prisma.coScholasticArea
      .findMany({ where: { organizationId, isActive: true }, select: AREA_SELECT, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })
      .then((rows) => rows.map(area));
  }

  // ── Sheets ─────────────────────────────────────────────────────────────────

  private async findTerm(rs: RecordScope, termResultId: string): Promise<Term> {
    const term = await this.prisma.termResult.findFirst({ where: { id: termResultId, organizationId: rs.organizationId, campusId: { in: [...rs.campusIds] } }, select: TERM_SELECT });
    if (!term) throw new NotFoundException('Result not found.');
    return term;
  }

  /** Sections whose classes sit the term's exams, limited to those the viewer teaches in that year unless they have full campus access. */
  private async termSections(rs: RecordScope, userId: string, term: Term) {
    const classes = await this.prisma.examPaper.findMany({ where: { examId: { in: term.exams.map((e) => e.exam.id) } }, select: { classId: true }, distinct: ['classId'] });
    const where: Prisma.SectionWhereInput = { campusId: term.campusId, classId: { in: classes.map((c) => c.classId) } };
    if (!rs.fullCampusIds.includes(term.campusId)) where.teachingAssignments = { some: { teacherId: userId, academicYearId: term.academicYearId } };
    return this.prisma.section.findMany({
      where,
      select: { id: true, name: true, campusId: true, classId: true, schoolClass: { select: { name: true, gradeLevel: true } } },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
    });
  }

  private async context(viewer: Viewer, termResultId: string, sectionId: string): Promise<SheetContext> {
    const rs = await this.access.resolve(viewer);
    const term = await this.findTerm(rs, termResultId);
    const section = (await this.termSections(rs, viewer.userId, term)).find((s) => s.id === sectionId);
    // Not one of their sections: hide the sheet rather than reveal it exists.
    if (!section) throw new NotFoundException('Section not found for this result.');
    return { rs, term, section, window: termWindow(term) };
  }

  private roster(ctx: SheetContext) {
    return this.prisma.enrollment.findMany({
      where: rosterWhere(ctx.section.id, ctx.window),
      select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
      orderBy: [{ rollNumber: { sort: 'asc', nulls: 'last' } }, { student: { firstName: 'asc' } }],
    });
  }

  private lockReason(term: Term, status: string | undefined): string | null {
    if (term.status === 'PUBLISHED') return 'The term result is published. Co-scholastic grades are locked.';
    if (status === 'SUBMITTED') return 'Submitted for approval.';
    if (status === 'APPROVED') return 'Approved. Ask an approver to reopen it for changes.';
    return null;
  }

  /** Inside a write: share-lock the term result so publishing can't happen meanwhile, and refuse once it is published. */
  private async lockDraftTerm(tx: Tx, termResultId: string) {
    const rows = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS status FROM "term_results" WHERE "id" = ${termResultId}::uuid FOR SHARE`;
    if (rows[0]?.status !== 'DRAFT') throw new ConflictException('The term result is published. Withdraw it before changing co-scholastic grades.');
  }

  /** The sections of a term result the viewer may work on, with progress and status. */
  async sheets(viewer: Viewer, access: AccessContext, termResultId: string) {
    const rs = await this.access.resolve(viewer);
    const term = await this.findTerm(rs, termResultId);
    const sections = await this.termSections(rs, viewer.userId, term);
    const window = termWindow(term);
    const [areas, sheets, enrolled, graded] = await Promise.all([
      this.activeAreas(rs.organizationId),
      this.prisma.coScholasticSheet.findMany({ where: { termResultId, sectionId: { in: sections.map((s) => s.id) } }, select: { ...SHEET_SELECT, sectionId: true } }),
      this.prisma.enrollment.groupBy({ by: ['sectionId'], where: rosterWhere({ in: sections.map((s) => s.id) }, window), _count: { _all: true } }),
      this.prisma.coScholasticGrade.groupBy({ by: ['sheetId'], where: { sheet: { termResultId }, area: { isActive: true } }, _count: { _all: true } }),
    ]);
    const canApprove = access.hasAtCampus('marks:approve', term.campusId);
    return present({
      term: { id: term.id, name: term.name, status: term.status, campusId: term.campusId },
      areas: areas.map((a) => ({ id: a.id, name: a.name })),
      items: sections.map((s) => {
        const sheet = sheets.find((x) => x.sectionId === s.id);
        const students = enrolled.find((e) => e.sectionId === s.id)?._count._all ?? 0;
        return {
          sectionId: s.id,
          className: s.schoolClass.name,
          sectionName: s.name,
          status: sheet?.status ?? null,
          students,
          graded: sheet ? (graded.find((g) => g.sheetId === sheet.id)?._count._all ?? 0) : 0,
          expected: students * areas.length,
          submittedBy: sheet?.submittedBy ?? null,
          reviewedBy: sheet?.reviewedBy ?? null,
          reviewNote: sheet?.reviewNote ?? null,
          canReview: canApprove && term.status === 'DRAFT' && sheet?.status === 'SUBMITTED' && sheet.submittedById !== viewer.userId,
        };
      }),
    });
  }

  async sheet(viewer: Viewer, access: AccessContext, termResultId: string, sectionId: string) {
    const ctx = await this.context(viewer, termResultId, sectionId);
    const [sheet, roster, areas] = await Promise.all([
      this.prisma.coScholasticSheet.findUnique({ where: { termResultId_sectionId: { termResultId, sectionId } }, select: SHEET_SELECT }),
      this.roster(ctx),
      this.activeAreas(ctx.rs.organizationId),
    ]);
    const grades = sheet ? await this.prisma.coScholasticGrade.findMany({ where: { sheetId: sheet.id }, select: { studentId: true, areaId: true, grade: true, remarks: true } }) : [];
    const locked = this.lockReason(ctx.term, sheet?.status);
    const canApprove = access.hasAtCampus('marks:approve', ctx.term.campusId);
    const draftTerm = ctx.term.status === 'DRAFT';
    return present({
      term: { id: ctx.term.id, name: ctx.term.name, status: ctx.term.status },
      section: { id: ctx.section.id, name: ctx.section.name, className: ctx.section.schoolClass.name },
      areas: areas.map(({ updatedAt: _u, ...a }) => a),
      sheet: sheet ?? { id: null, status: null, submittedById: null, submittedAt: null, reviewedAt: null, reviewNote: null, submittedBy: null, reviewedBy: null },
      lockedReason: locked,
      canEdit: locked === null && areas.length > 0,
      canSubmit: locked === null && areas.length > 0 && roster.length > 0 && !!sheet,
      canReview: canApprove && draftTerm && sheet?.status === 'SUBMITTED' && sheet.submittedById !== viewer.userId,
      canReopen: canApprove && draftTerm && sheet?.status === 'APPROVED',
      students: roster.map((r) => ({
        ...r.student,
        rollNumber: r.rollNumber,
        grades: Object.fromEntries(grades.filter((g) => g.studentId === r.student.id).map((g) => [g.areaId, { grade: g.grade, remarks: g.remarks }])),
      })),
    });
  }

  async save(viewer: Viewer, termResultId: string, sectionId: string, input: SaveCoScholasticInput) {
    const ctx = await this.context(viewer, termResultId, sectionId);
    const existing = await this.prisma.coScholasticSheet.findUnique({ where: { termResultId_sectionId: { termResultId, sectionId } }, select: { status: true } });
    const locked = this.lockReason(ctx.term, existing?.status);
    if (locked) throw new ConflictException(locked);
    const roster = new Set((await this.roster(ctx)).map((r) => r.student.id));
    const outsiders = input.records.filter((r) => !roster.has(r.studentId));
    if (outsiders.length) throw new BadRequestException(`${outsiders.length} student(s) are not in this section for this result.`);
    const areas = new Map((await this.activeAreas(ctx.rs.organizationId)).map((a) => [a.id, a]));
    for (const r of input.records) {
      const a = areas.get(r.areaId);
      if (!a) throw new BadRequestException('Choose one of the active co-scholastic areas.');
      if (r.grade !== null && !a.grades.some((g) => g.grade === r.grade)) throw new BadRequestException(`${r.grade} is not a grade on the ${a.name} scale.`);
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockDraftTerm(tx, termResultId);
      const sheet = await tx.coScholasticSheet.upsert({
        where: { termResultId_sectionId: { termResultId, sectionId } },
        create: { organizationId: ctx.rs.organizationId, campusId: ctx.term.campusId, termResultId, sectionId },
        update: {},
        select: { id: true, status: true },
      });
      // Re-check inside the transaction: someone may have submitted meanwhile.
      if (sheet.status !== 'DRAFT') throw new ConflictException('These grades were submitted meanwhile. Reload to see their status.');
      let saved = 0;
      let cleared = 0;
      for (const r of input.records) {
        const key = { sheetId_studentId_areaId: { sheetId: sheet.id, studentId: r.studentId, areaId: r.areaId } };
        if (r.grade === null) {
          cleared += (await tx.coScholasticGrade.deleteMany({ where: key.sheetId_studentId_areaId })).count;
          continue;
        }
        await tx.coScholasticGrade.upsert({
          where: key,
          create: { organizationId: ctx.rs.organizationId, sheetId: sheet.id, studentId: r.studentId, areaId: r.areaId, grade: r.grade, remarks: r.remarks, enteredById: viewer.userId },
          update: { grade: r.grade, remarks: r.remarks, enteredById: viewer.userId },
        });
        saved++;
      }
      await this.audit.record(
        {
          action: 'MARKS_SAVED',
          module: 'marks',
          entityType: 'CoScholasticSheet',
          entityId: sheet.id,
          campusId: ctx.term.campusId,
          summary: `${ctx.term.name}: co-scholastic grades saved for ${ctx.section.schoolClass.name} ${ctx.section.name} (${saved} saved, ${cleared} cleared)`,
        },
        tx,
      );
      return { saved, cleared };
    });
  }

  async submit(viewer: Viewer, termResultId: string, sectionId: string) {
    const ctx = await this.context(viewer, termResultId, sectionId);
    const sheet = await this.prisma.coScholasticSheet.findUnique({ where: { termResultId_sectionId: { termResultId, sectionId } }, select: { id: true, status: true } });
    const locked = this.lockReason(ctx.term, sheet?.status);
    if (locked) throw new ConflictException(locked);
    if (!sheet) throw new BadRequestException('Enter grades before submitting.');
    const [roster, areas, grades] = await Promise.all([
      this.roster(ctx),
      this.activeAreas(ctx.rs.organizationId),
      this.prisma.coScholasticGrade.findMany({ where: { sheetId: sheet.id }, select: { studentId: true, areaId: true } }),
    ]);
    if (!areas.length) throw new BadRequestException('There are no active co-scholastic areas.');
    const missing = missingCoScholasticGrades(
      roster.map((r) => r.student.id),
      areas.map((a) => a.id),
      grades,
    );
    if (missing > 0) throw new BadRequestException(`${missing} grade(s) are still missing. Every student needs a grade in every area.`);
    return this.prisma.$transaction(async (tx) => {
      await this.lockDraftTerm(tx, termResultId);
      const { count } = await tx.coScholasticSheet.updateMany({
        where: { id: sheet.id, status: 'DRAFT' },
        data: { status: 'SUBMITTED', submittedById: viewer.userId, submittedAt: new Date(), reviewedById: null, reviewedAt: null, reviewNote: null },
      });
      if (!count) throw new ConflictException('These grades were already submitted.');
      await this.audit.record(
        { action: 'SUBMIT', module: 'marks', entityType: 'CoScholasticSheet', entityId: sheet.id, campusId: ctx.term.campusId, summary: `${ctx.term.name}: co-scholastic grades submitted for ${ctx.section.schoolClass.name} ${ctx.section.name}` },
        tx,
      );
      return { status: 'SUBMITTED' as const };
    });
  }

  private assertApprover(access: AccessContext, ctx: SheetContext) {
    if (!access.hasAtCampus('marks:approve', ctx.term.campusId)) throw new ForbiddenException('You cannot approve grades at this campus.');
    if (ctx.term.status !== 'DRAFT') throw new ConflictException('The term result is published. Withdraw it before reviewing co-scholastic grades.');
  }

  async review(viewer: Viewer, access: AccessContext, termResultId: string, sectionId: string, input: ReviewMarkSheetInput) {
    const ctx = await this.context(viewer, termResultId, sectionId);
    this.assertApprover(access, ctx);
    const sheet = await this.prisma.coScholasticSheet.findUnique({ where: { termResultId_sectionId: { termResultId, sectionId } }, select: { id: true, status: true, submittedById: true } });
    if (!sheet || sheet.status !== 'SUBMITTED') throw new ConflictException('Only submitted grades can be reviewed.');
    if (sheet.submittedById === viewer.userId) throw new ForbiddenException('You cannot review grades you submitted yourself.');
    const status = input.decision === 'APPROVE' ? ('APPROVED' as const) : ('DRAFT' as const);
    return this.prisma.$transaction(async (tx) => {
      await this.lockDraftTerm(tx, termResultId);
      const { count } = await tx.coScholasticSheet.updateMany({
        where: { id: sheet.id, status: 'SUBMITTED' },
        data: { status, reviewedById: viewer.userId, reviewedAt: new Date(), reviewNote: input.note },
      });
      if (!count) throw new ConflictException('These grades were already reviewed.');
      await this.audit.record(
        {
          action: input.decision === 'APPROVE' ? 'APPROVE' : 'RETURN',
          module: 'marks',
          entityType: 'CoScholasticSheet',
          entityId: sheet.id,
          campusId: ctx.term.campusId,
          summary: `${ctx.term.name}: co-scholastic grades for ${ctx.section.schoolClass.name} ${ctx.section.name} ${input.decision === 'APPROVE' ? 'approved' : 'returned for changes'}${input.note ? ` — ${input.note}` : ''}`,
        },
        tx,
      );
      return { status };
    });
  }

  async reopen(viewer: Viewer, access: AccessContext, termResultId: string, sectionId: string, input: ReopenMarkSheetInput) {
    const ctx = await this.context(viewer, termResultId, sectionId);
    this.assertApprover(access, ctx);
    const sheet = await this.prisma.coScholasticSheet.findUnique({ where: { termResultId_sectionId: { termResultId, sectionId } }, select: { id: true, status: true } });
    if (!sheet || sheet.status !== 'APPROVED') throw new ConflictException('Only approved grades can be reopened.');
    return this.prisma.$transaction(async (tx) => {
      await this.lockDraftTerm(tx, termResultId);
      const { count } = await tx.coScholasticSheet.updateMany({
        where: { id: sheet.id, status: 'APPROVED' },
        data: { status: 'DRAFT', reviewedById: viewer.userId, reviewedAt: new Date(), reviewNote: input.note },
      });
      if (!count) throw new ConflictException('These grades were changed meanwhile.');
      await this.audit.record(
        { action: 'REOPEN', module: 'marks', entityType: 'CoScholasticSheet', entityId: sheet.id, campusId: ctx.term.campusId, summary: `${ctx.term.name}: co-scholastic grades for ${ctx.section.schoolClass.name} ${ctx.section.name} reopened — ${input.note}` },
        tx,
      );
      return { status: 'DRAFT' as const };
    });
  }
}
