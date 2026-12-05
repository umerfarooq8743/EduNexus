import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  AcademicsListQuery,
  ClassSubjectInput,
  TeachingAssignmentInput,
  UpdateClassSubjectInput,
} from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import type { DataScope } from '../access/access-context.js';
import { fullCampusIds, RecordScopeService, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

const TEACHER_ROLE_KEYS = ['teacher', 'class_teacher'];

@Injectable()
export class AcademicsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly records: RecordScopeService,
  ) {}

  /**
   * Academic structure for dropdowns: years, classes and the sections the viewer may work with.
   * Teachers only get the sections they are assigned to.
   */
  async options(viewer: Viewer) {
    const rs = await this.records.resolve(viewer);
    const sections = await this.prisma.section.findMany({
      where: { AND: [RecordScopeService.sectionWhere(rs), { isActive: true }] },
      select: {
        id: true,
        name: true,
        code: true,
        capacity: true,
        classId: true,
        campusId: true,
        schoolClass: { select: { name: true, gradeLevel: true } },
        campus: { select: { name: true, code: true } },
        _count: { select: { enrollments: { where: { status: 'ACTIVE' } } } },
      },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { name: 'asc' }],
    });
    const classIds = new Set(sections.map((s) => s.classId));
    const [classes, academicYears] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: {
          organizationId: rs.organizationId,
          isActive: true,
          OR: [{ campusId: { in: [...rs.fullCampusIds] } }, { id: { in: [...classIds] } }],
        },
        select: { id: true, name: true, code: true, gradeLevel: true, campusId: true },
        orderBy: [{ gradeLevel: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.academicYear.findMany({
        where: { organizationId: rs.organizationId, isActive: true },
        select: { id: true, name: true, code: true, startDate: true, endDate: true, isCurrent: true },
        orderBy: { startDate: 'desc' },
      }),
    ]);
    return {
      academicYears,
      classes,
      sections: sections.map(({ _count, schoolClass, campus, ...s }) => ({
        ...s,
        className: schoolClass.name,
        gradeLevel: schoolClass.gradeLevel,
        campusName: campus.name,
        campusCode: campus.code,
        enrolled: _count.enrollments,
      })),
    };
  }

  /** Users holding a teaching role at a campus in scope. */
  async teachers(scope: DataScope) {
    const now = new Date();
    return this.prisma.user.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        status: { in: ['ACTIVE', 'INVITED'] },
        roles: {
          some: {
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            AND: [
              { OR: [{ campusId: null }, { campusId: { in: [...scope.campusIds] } }] },
              {
                role: {
                  deletedAt: null,
                  OR: [{ systemKey: { in: TEACHER_ROLE_KEYS } }, { dataScope: 'ASSIGNED_SECTIONS' }],
                },
              },
            ],
          },
        },
      },
      select: { id: true, firstName: true, lastName: true, email: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 500,
    });
  }

  /** Active subjects of the organization, for curriculum and assignment pickers. */
  async subjects(scope: DataScope) {
    return this.prisma.subject.findMany({
      where: { organizationId: scope.organizationId, isActive: true },
      select: { id: true, name: true, code: true, type: true, color: true },
      orderBy: { name: 'asc' },
    });
  }

  // ── Class subjects (curriculum) ────────────────────────────────────────────

  async listClassSubjects(scope: DataScope, classId?: string) {
    return this.prisma.classSubject.findMany({
      where: {
        organizationId: scope.organizationId,
        campusId: { in: [...scope.campusIds] },
        ...(classId ? { classId } : {}),
      },
      select: {
        id: true,
        classId: true,
        campusId: true,
        periodsPerWeek: true,
        isOptional: true,
        schoolClass: { select: { name: true, gradeLevel: true } },
        subject: { select: { id: true, name: true, code: true, type: true, color: true } },
      },
      orderBy: [{ schoolClass: { gradeLevel: 'asc' } }, { subject: { name: 'asc' } }],
    });
  }

  private async writableClass(scope: DataScope, classId: string) {
    const schoolClass = await this.prisma.schoolClass.findFirst({
      where: { id: classId, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } },
      select: { id: true, campusId: true, name: true },
    });
    if (!schoolClass) throw new NotFoundException('Class not found.');
    return schoolClass;
  }

  async createClassSubject(scope: DataScope, input: ClassSubjectInput) {
    const schoolClass = await this.writableClass(scope, input.classId);
    const subject = await this.prisma.subject.findFirst({
      where: { id: input.subjectId, organizationId: scope.organizationId, isActive: true },
      select: { name: true },
    });
    if (!subject) throw new BadRequestException('Subject does not exist or is inactive.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.classSubject.create({
        data: { ...input, organizationId: scope.organizationId, campusId: schoolClass.campusId },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'academics',
          entityType: 'ClassSubject',
          entityId: row.id,
          campusId: row.campusId,
          summary: `Added ${subject.name} to ${schoolClass.name}`,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  private async getClassSubject(scope: DataScope, id: string) {
    const row = await this.prisma.classSubject.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } },
    });
    if (!row) throw new NotFoundException('Class subject not found.');
    return row;
  }

  async updateClassSubject(scope: DataScope, id: string, input: UpdateClassSubjectInput) {
    const before = await this.getClassSubject(scope, id);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.classSubject.update({ where: { id }, data: input });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'academics',
          entityType: 'ClassSubject',
          entityId: id,
          campusId: after.campusId,
          summary: 'Updated class subject',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async removeClassSubject(scope: DataScope, id: string) {
    const before = await this.getClassSubject(scope, id);
    const inUse = await this.prisma.teachingAssignment.count({
      where: { subjectId: before.subjectId, section: { classId: before.classId } },
    });
    if (inUse) {
      throw new BadRequestException(
        'Teachers are assigned to this subject in this class. Remove those assignments first.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.classSubject.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'academics',
          entityType: 'ClassSubject',
          entityId: id,
          campusId: before.campusId,
          summary: 'Removed class subject',
          before,
        },
        tx,
      );
    });
  }

  // ── Teaching assignments ───────────────────────────────────────────────────

  async listAssignments(viewer: Viewer, q: AcademicsListQuery) {
    const rs = await this.records.resolve(viewer);
    const where = {
      section: RecordScopeService.sectionWhere(rs),
      ...(q.campusId ? { campusId: q.campusId } : {}),
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(q.sectionId ? { sectionId: q.sectionId } : {}),
      ...(q.classId ? { section: { AND: [RecordScopeService.sectionWhere(rs), { classId: q.classId }] } } : {}),
      ...(q.teacherId ? { teacherId: q.teacherId } : {}),
      ...(q.search
        ? {
            OR: [
              { teacher: { firstName: { contains: q.search, mode: 'insensitive' as const } } },
              { teacher: { lastName: { contains: q.search, mode: 'insensitive' as const } } },
              { subject: { name: { contains: q.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where,
        select: {
          id: true,
          isClassTeacher: true,
          campusId: true,
          academicYear: { select: { id: true, name: true } },
          section: {
            select: { id: true, name: true, schoolClass: { select: { id: true, name: true } } },
          },
          subject: { select: { id: true, name: true, code: true } },
          teacher: { select: { id: true, firstName: true, lastName: true, email: true } },
          createdAt: true,
        },
        orderBy: q.sortBy
          ? orderByFor(q, ['createdAt'], [])
          : [{ section: { schoolClass: { gradeLevel: 'asc' } } }, { section: { name: 'asc' } }, { createdAt: 'asc' }],
        ...pageArgs(q),
      }),
      this.prisma.teachingAssignment.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async createAssignment(scope: DataScope, input: TeachingAssignmentInput) {
    const section = await this.prisma.section.findFirst({
      where: { id: input.sectionId, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } },
      select: { id: true, campusId: true, classId: true, name: true, schoolClass: { select: { name: true } } },
    });
    if (!section) throw new NotFoundException('Section not found.');
    const year = await this.prisma.academicYear.findFirst({
      where: { id: input.academicYearId, organizationId: scope.organizationId },
      select: { id: true },
    });
    if (!year) throw new BadRequestException('Academic year does not exist.');
    if (input.subjectId) {
      const mapped = await this.prisma.classSubject.count({
        where: { classId: section.classId, subjectId: input.subjectId },
      });
      if (!mapped) {
        throw new BadRequestException('This subject is not part of the class curriculum. Add it to the class first.');
      }
    }
    const teachers = await this.teachers({ ...scope, campusIds: [section.campusId] });
    const teacher = teachers.find((t) => t.id === input.teacherId);
    if (!teacher) throw new BadRequestException('The selected user does not hold a teaching role at this campus.');

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.teachingAssignment.create({
        data: { ...input, organizationId: scope.organizationId, campusId: section.campusId },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'academics',
          entityType: 'TeachingAssignment',
          entityId: row.id,
          campusId: row.campusId,
          summary: `Assigned ${teacher.firstName} ${teacher.lastName} to ${section.schoolClass.name} ${section.name}${input.isClassTeacher ? ' as class teacher' : ''}`,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  async removeAssignment(scope: DataScope, id: string) {
    const before = await this.prisma.teachingAssignment.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: fullCampusIds(scope) } },
    });
    if (!before) throw new NotFoundException('Teaching assignment not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.teachingAssignment.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'academics',
          entityType: 'TeachingAssignment',
          entityId: id,
          campusId: before.campusId,
          summary: 'Removed teaching assignment',
          before,
        },
        tx,
      );
    });
  }
}
