import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AssignmentInput, AssignmentListQuery, GradeSubmissionsInput, UpdateAssignmentInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { AccessContext } from '../access/access-context.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { AssessmentAccess } from './assessment.helpers.js';

const ASSIGNMENT_SELECT = {
  id: true,
  campusId: true,
  academicYearId: true,
  sectionId: true,
  subjectId: true,
  title: true,
  instructions: true,
  assignedDate: true,
  dueDate: true,
  maxMarks: true,
  status: true,
  createdById: true,
  createdAt: true,
  section: { select: { id: true, name: true, schoolClass: { select: { id: true, name: true } } } },
  subject: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.AssignmentSelect;

type AssignmentRow = Prisma.AssignmentGetPayload<{ select: typeof ASSIGNMENT_SELECT }>;

@Injectable()
export class AssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AssessmentAccess,
    private readonly audit: AuditService,
  ) {}

  private where(rs: RecordScope): Prisma.AssignmentWhereInput {
    return { organizationId: rs.organizationId, campusId: { in: [...rs.campusIds] }, section: RecordScopeService.sectionWhere(rs) };
  }

  async list(viewer: Viewer, q: AssignmentListQuery) {
    const rs = await this.access.resolve(viewer);
    const where: Prisma.AssignmentWhereInput = {
      AND: [
        this.where(rs),
        q.sectionId ? { sectionId: q.sectionId } : {},
        q.subjectId ? { subjectId: q.subjectId } : {},
        q.status ? { status: q.status } : {},
        q.search ? { title: { contains: q.search, mode: 'insensitive' as const } } : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.assignment.findMany({
        where,
        select: {
          ...ASSIGNMENT_SELECT,
          _count: { select: { submissions: { where: { status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } } } } },
        },
        orderBy: orderByFor(q, ['dueDate', 'title', 'createdAt'], [{ dueDate: 'desc' }, { createdAt: 'desc' }]),
        ...pageArgs(q),
      }),
      this.prisma.assignment.count({ where }),
    ]);
    const rosterSizes = await this.prisma.enrollment.groupBy({
      by: ['sectionId'],
      where: { sectionId: { in: [...new Set(items.map((i) => i.sectionId))] }, status: 'ACTIVE' },
      _count: { _all: true },
    });
    const sizeBy = new Map(rosterSizes.map((r) => [r.sectionId, r._count._all]));
    return paginated(
      present(items.map(({ _count, ...a }) => ({ ...a, handedIn: _count.submissions, students: sizeBy.get(a.sectionId) ?? 0 }))),
      total,
      q,
    );
  }

  private async findVisible(rs: RecordScope, id: string): Promise<AssignmentRow> {
    const a = await this.prisma.assignment.findFirst({ where: { AND: [{ id }, this.where(rs)] }, select: ASSIGNMENT_SELECT });
    if (!a) throw new NotFoundException('Assignment not found.');
    return a;
  }

  /** Teachers may change only their own assignments; campus-wide staff may change any. */
  private assertOwner(rs: RecordScope, viewer: Viewer, a: AssignmentRow) {
    if (!rs.fullCampusIds.includes(a.campusId) && a.createdById !== viewer.userId) {
      throw new ForbiddenException('You can only change assignments you created.');
    }
  }

  async get(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const a = await this.findVisible(rs, id);
    const [roster, submissions] = await Promise.all([
      this.prisma.enrollment.findMany({
        where: { sectionId: a.sectionId, academicYearId: a.academicYearId, status: 'ACTIVE', student: { deletedAt: null } },
        select: { rollNumber: true, student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } } },
        orderBy: [{ rollNumber: { sort: 'asc', nulls: 'last' } }, { student: { firstName: 'asc' } }],
      }),
      this.prisma.assignmentSubmission.findMany({
        where: { assignmentId: id },
        select: { studentId: true, status: true, submittedOn: true, marks: true, feedback: true, gradedAt: true, gradedBy: { select: { firstName: true, lastName: true } } },
      }),
    ]);
    const byStudent = new Map(submissions.map((s) => [s.studentId, s]));
    return present({
      ...a,
      /** Owner or full-campus access; the edit/grade permission is checked separately. */
      canManage: rs.fullCampusIds.includes(a.campusId) || a.createdById === viewer.userId,
      students: roster.map((r) => ({
        ...r.student,
        rollNumber: r.rollNumber,
        submission: byStudent.get(r.student.id) ?? { status: 'PENDING' as const, submittedOn: null, marks: null, feedback: null, gradedAt: null, gradedBy: null },
      })),
    });
  }

  /** Section × subject pairs the viewer may set assignments for in the current year. */
  options(viewer: Viewer, access: AccessContext) {
    return this.access.teachingOptions(viewer, access.campusesWith('assignments:create'));
  }

  async create(viewer: Viewer, access: AccessContext, input: AssignmentInput) {
    const rs = await this.access.resolve(viewer);
    const section = await this.prisma.section.findFirst({
      where: { AND: [{ id: input.sectionId }, RecordScopeService.sectionWhere(rs)] },
      select: { id: true, name: true, campusId: true, classId: true, schoolClass: { select: { name: true } } },
    });
    if (!section) throw new NotFoundException('Section not found.');
    if (!access.hasAtCampus('assignments:create', section.campusId)) throw new ForbiddenException('You cannot create assignments at this campus.');
    const year = await this.prisma.academicYear.findFirst({ where: { organizationId: rs.organizationId, isCurrent: true }, select: { id: true } });
    if (!year) throw new BadRequestException('Set a current academic year first.');
    const curriculum = await this.prisma.classSubject.findFirst({ where: { classId: section.classId, subjectId: input.subjectId }, select: { subject: { select: { name: true } } } });
    if (!curriculum) throw new BadRequestException(`This subject is not taught in ${section.schoolClass.name}.`);
    if (!(await this.access.teaches(rs, viewer.userId, section, input.subjectId, year.id))) {
      throw new ForbiddenException('You can only set assignments for subjects you teach in this section.');
    }
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.assignment.create({
        data: {
          organizationId: rs.organizationId,
          campusId: section.campusId,
          academicYearId: year.id,
          sectionId: section.id,
          subjectId: input.subjectId,
          title: input.title,
          instructions: input.instructions,
          assignedDate: toDateOnly(input.assignedDate),
          dueDate: toDateOnly(input.dueDate),
          maxMarks: input.maxMarks,
          createdById: viewer.userId,
        },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'assignments',
          entityType: 'Assignment',
          entityId: a.id,
          campusId: a.campusId,
          summary: `Assignment "${a.title}" set for ${section.schoolClass.name} ${section.name} (${curriculum.subject.name}), due ${input.dueDate}`,
        },
        tx,
      );
      return present(a);
    });
  }

  async update(viewer: Viewer, id: string, input: UpdateAssignmentInput) {
    const rs = await this.access.resolve(viewer);
    const a = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, a);
    const assignedDate = input.assignedDate ?? fromDateOnly(a.assignedDate);
    const dueDate = input.dueDate ?? fromDateOnly(a.dueDate);
    if (dueDate < assignedDate) throw new BadRequestException('The due date must be on or after the assigned date.');
    if (input.maxMarks !== undefined && input.maxMarks !== null) {
      const above = await this.prisma.assignmentSubmission.count({ where: { assignmentId: id, marks: { gt: input.maxMarks } } });
      if (above) throw new ConflictException(`${above} submission(s) already have more than ${input.maxMarks} marks.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.assignment.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
          ...(input.maxMarks !== undefined ? { maxMarks: input.maxMarks } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          assignedDate: toDateOnly(assignedDate),
          dueDate: toDateOnly(dueDate),
        },
        select: ASSIGNMENT_SELECT,
      });
      await this.audit.record(
        { action: 'UPDATE', module: 'assignments', entityType: 'Assignment', entityId: id, campusId: a.campusId, summary: `Updated assignment "${after.title}"`, before: present(a), after: present(after) },
        tx,
      );
      return present(after);
    });
  }

  async remove(viewer: Viewer, id: string) {
    const rs = await this.access.resolve(viewer);
    const a = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, a);
    const handedIn = await this.prisma.assignmentSubmission.count({ where: { assignmentId: id, status: { in: ['SUBMITTED', 'LATE', 'GRADED'] } } });
    if (handedIn) throw new ConflictException('Students have already handed this in. Close the assignment instead of deleting it.');
    await this.prisma.$transaction(async (tx) => {
      await tx.assignment.delete({ where: { id } });
      await this.audit.record(
        { action: 'DELETE', module: 'assignments', entityType: 'Assignment', entityId: id, campusId: a.campusId, summary: `Deleted assignment "${a.title}"`, before: present(a) },
        tx,
      );
    });
  }

  async grade(viewer: Viewer, id: string, input: GradeSubmissionsInput) {
    const rs = await this.access.resolve(viewer);
    const a = await this.findVisible(rs, id);
    this.assertOwner(rs, viewer, a);
    const roster = await this.prisma.enrollment.findMany({
      where: { sectionId: a.sectionId, academicYearId: a.academicYearId, status: 'ACTIVE' },
      select: { studentId: true },
    });
    const inSection = new Set(roster.map((r) => r.studentId));
    if (input.records.some((r) => !inSection.has(r.studentId))) throw new BadRequestException('Some students are not in this section.');
    const max = a.maxMarks === null ? null : Number(a.maxMarks);
    for (const r of input.records) {
      if (r.marks !== null && max === null) throw new BadRequestException('This assignment is not marked. Remove the marks or set maximum marks first.');
      if (r.marks !== null && max !== null && r.marks > max) throw new BadRequestException(`Marks cannot exceed the maximum of ${max}.`);
      if (r.marks !== null && r.status !== 'GRADED') throw new BadRequestException('Only graded submissions can have marks.');
      if (['SUBMITTED', 'LATE', 'GRADED'].includes(r.status) && !r.submittedOn && r.status !== 'GRADED') {
        throw new BadRequestException('Enter the date the work was handed in.');
      }
    }
    return this.prisma.$transaction(async (tx) => {
      for (const r of input.records) {
        const graded = r.status === 'GRADED';
        await tx.assignmentSubmission.upsert({
          where: { assignmentId_studentId: { assignmentId: id, studentId: r.studentId } },
          create: {
            organizationId: rs.organizationId,
            assignmentId: id,
            studentId: r.studentId,
            status: r.status,
            submittedOn: r.submittedOn ? toDateOnly(r.submittedOn) : null,
            marks: r.marks,
            feedback: r.feedback,
            gradedById: graded ? viewer.userId : null,
            gradedAt: graded ? new Date() : null,
          },
          update: {
            status: r.status,
            submittedOn: r.submittedOn ? toDateOnly(r.submittedOn) : null,
            marks: r.marks,
            feedback: r.feedback,
            gradedById: graded ? viewer.userId : null,
            gradedAt: graded ? new Date() : null,
          },
        });
      }
      await this.audit.record(
        { action: 'UPDATE', module: 'assignments', entityType: 'Assignment', entityId: id, campusId: a.campusId, summary: `Recorded ${input.records.length} submission(s) for "${a.title}"` },
        tx,
      );
      return { saved: input.records.length };
    });
  }
}
