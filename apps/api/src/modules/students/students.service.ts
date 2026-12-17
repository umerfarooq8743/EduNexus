import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { summarizeAttendance, type AttendanceCounts } from '@school/shared';
import type {
  AddStudentGuardianInput,
  CreateStudentInput,
  GuardianInput,
  GuardianLinkInput,
  PromoteStudentsInput,
  SetStudentStatusInput,
  StudentListQuery,
  StudentMedicalInput,
  TransferStudentInput,
  UpdateStudentInput,
  WithdrawStudentInput,
} from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { fromDateOnly, presentDateOnly, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import type { AccessContext } from '../access/access-context.js';
import { fullCampusIds, RecordScopeService, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

export const STUDENT_LIST_SELECT = {
  id: true,
  admissionNumber: true,
  firstName: true,
  lastName: true,
  gender: true,
  dateOfBirth: true,
  status: true,
  photoUrl: true,
  admissionDate: true,
  campusId: true,
  campus: { select: { id: true, name: true, code: true } },
  enrollments: {
    where: { status: 'ACTIVE' },
    take: 1,
    select: {
      id: true,
      rollNumber: true,
      academicYear: { select: { id: true, name: true } },
      schoolClass: { select: { id: true, name: true, gradeLevel: true } },
      section: { select: { id: true, name: true } },
    },
  },
  guardians: {
    where: { isPrimary: true },
    take: 1,
    select: {
      relationship: true,
      guardian: { select: { id: true, firstName: true, lastName: true, phone: true } },
    },
  },
} as const satisfies Prisma.StudentSelect;

type SectionTarget = {
  id: string;
  campusId: string;
  classId: string;
  capacity: number;
  name: string;
  schoolClass: { name: string; gradeLevel: number };
};

const SECTION_TARGET_SELECT = {
  id: true,
  campusId: true,
  classId: true,
  capacity: true,
  name: true,
  schoolClass: { select: { name: true, gradeLevel: true } },
} as const;

/** Flatten list rows: current placement and primary guardian as plain fields. */
function presentListRow<T extends { enrollments: unknown[]; guardians: unknown[] }>(row: T) {
  const { enrollments, guardians, ...rest } = row;
  return presentDateOnly({
    ...rest,
    currentEnrollment: enrollments[0] ?? null,
    primaryGuardian: guardians[0] ?? null,
  });
}

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly records: RecordScopeService,
  ) {}

  // ── Queries ────────────────────────────────────────────────────────────────

  async list(viewer: Viewer, q: StudentListQuery) {
    const rs = await this.records.resolve(viewer);
    const filters: Prisma.StudentWhereInput[] = [RecordScopeService.studentWhere(rs)];
    if (q.campusId) filters.push({ campusId: q.campusId });
    if (q.status) filters.push({ status: q.status });
    if (q.gender) filters.push({ gender: q.gender });
    if (q.classId || q.sectionId) {
      filters.push({
        enrollments: {
          some: {
            status: 'ACTIVE',
            ...(q.classId ? { classId: q.classId } : {}),
            ...(q.sectionId ? { sectionId: q.sectionId } : {}),
          },
        },
      });
    }
    if (q.search) {
      const s = q.search;
      const words = s.split(/\s+/).filter(Boolean).slice(0, 4);
      filters.push({
        OR: [
          { admissionNumber: { contains: s, mode: 'insensitive' } },
          { AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }] })) },
          { guardians: { some: { guardian: { phone: { contains: s } } } } },
        ],
      });
    }
    const where: Prisma.StudentWhereInput = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        select: STUDENT_LIST_SELECT,
        orderBy: orderByFor(
          q,
          ['firstName', 'lastName', 'admissionNumber', 'admissionDate', 'status', 'createdAt'],
          [{ firstName: 'asc' }, { lastName: 'asc' }],
        ),
        ...pageArgs(q),
      }),
      this.prisma.student.count({ where }),
    ]);
    return paginated(rows.map(presentListRow), total, q);
  }

  /** Visible student or 404 (never reveals records outside the viewer's scope). */
  async findVisible(viewer: Viewer, id: string) {
    const rs = await this.records.resolve(viewer);
    const student = await this.prisma.student.findFirst({
      where: { AND: [{ id }, RecordScopeService.studentWhere(rs)] },
      select: { id: true, campusId: true, firstName: true, lastName: true, status: true, admissionNumber: true },
    });
    if (!student) throw new NotFoundException('Student not found.');
    return student;
  }

  /** Writes to a student need full record access at the student's campus. */
  private async findWritable(viewer: Viewer, id: string) {
    const student = await this.findVisible(viewer, id);
    if (!fullCampusIds(viewer.scope).includes(student.campusId)) {
      throw new ForbiddenException('You can only view this student.');
    }
    return student;
  }

  /** 360° profile. Medical data is included only with `student_medical:view` at the campus. */
  async profile(viewer: Viewer, access: AccessContext, id: string) {
    const { campusId } = await this.findVisible(viewer, id);
    const canViewMedical = access.hasAtCampus('student_medical:view', campusId);
    const canSeeAccount = access.hasAtCampus('users:view', campusId);
    const canManageAccount = fullCampusIds(viewer.scope).includes(campusId) && access.hasAtCampus('students:edit', campusId) && access.hasAtCampus('users:edit', campusId);
    const student = await this.prisma.student.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        organizationId: true,
        campusId: true,
        admissionNumber: true,
        firstName: true,
        lastName: true,
        gender: true,
        dateOfBirth: true,
        nationalId: true,
        nationality: true,
        religion: true,
        email: true,
        phone: true,
        photoUrl: true,
        address: true,
        status: true,
        admissionDate: true,
        previousSchool: true,
        createdAt: true,
        updatedAt: true,
        campus: { select: { id: true, name: true, code: true } },
        admissionCategory: { select: { id: true, label: true } },
        guardians: {
          select: {
            relationship: true,
            isPrimary: true,
            isEmergencyContact: true,
            canPickUp: true,
            receivesCommunication: true,
            guardian: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                phone: true,
                alternatePhone: true,
                email: true,
                occupation: true,
                nationalId: true,
                address: true,
              },
            },
          },
          orderBy: [{ isPrimary: 'desc' }],
        },
        enrollments: {
          select: {
            id: true,
            status: true,
            rollNumber: true,
            startDate: true,
            endDate: true,
            endReason: true,
            campus: { select: { id: true, name: true, code: true } },
            academicYear: { select: { id: true, name: true } },
            schoolClass: { select: { id: true, name: true, gradeLevel: true } },
            section: { select: { id: true, name: true } },
          },
          orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        },
        application: { select: { id: true, applicationNumber: true, status: true, createdAt: true } },
        medical: canViewMedical,
        user: { select: { id: true, email: true, firstName: true, lastName: true, status: true } },
      },
    });

    const current = student.enrollments.find((e) => e.status === 'ACTIVE') ?? null;
    let attendance = null;
    if (current) {
      const counts = await this.prisma.studentAttendance.groupBy({
        by: ['status'],
        where: { studentId: id, enrollment: { academicYearId: current.academicYear.id }, periodId: null },
        _count: { _all: true },
      });
      const map: AttendanceCounts = {};
      for (const c of counts) map[c.status] = c._count._all;
      attendance = { academicYear: current.academicYear, counts: map, ...summarizeAttendance(map) };
    }
    const { user, ...rest } = student;
    return presentDateOnly({ ...rest, account: canSeeAccount ? user : null, canManageAccount, currentEnrollment: current, attendance, canViewMedical });
  }

  /** Activity timeline built from the immutable audit log (no before/after payloads). */
  async timeline(viewer: Viewer, id: string) {
    await this.findVisible(viewer, id);
    const related = await this.prisma.student.findUniqueOrThrow({
      where: { id },
      select: {
        enrollments: { select: { id: true } },
        application: { select: { id: true } },
      },
    });
    const ids = [id, ...related.enrollments.map((e) => e.id)];
    if (related.application) ids.push(related.application.id);
    return this.prisma.auditLog.findMany({
      where: { organizationId: viewer.scope.organizationId, entityId: { in: ids } },
      select: { id: true, action: true, entityType: true, summary: true, actorName: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  // ── Registration ───────────────────────────────────────────────────────────

  private async currentAcademicYear(tx: Tx, organizationId: string) {
    const year = await tx.academicYear.findFirst({
      where: { organizationId, isCurrent: true },
      select: { id: true, name: true, startDate: true, endDate: true },
    });
    if (!year) {
      throw new BadRequestException('Set a current academic year in master data before enrolling students.');
    }
    return year;
  }

  private async sectionFor(tx: Tx, organizationId: string, sectionId: string, campusIds: readonly string[]) {
    const section = await tx.section.findFirst({
      where: { id: sectionId, organizationId, campusId: { in: [...campusIds] }, isActive: true },
      select: SECTION_TARGET_SELECT,
    });
    if (!section) throw new BadRequestException('The selected section does not exist or is outside your campus access.');
    return section;
  }

  /** Throws when the section cannot take `incoming` more students. */
  async assertCapacity(tx: Tx, section: SectionTarget, incoming = 1) {
    const enrolled = await tx.enrollment.count({ where: { sectionId: section.id, status: 'ACTIVE' } });
    if (enrolled + incoming > section.capacity) {
      throw new ConflictException(
        `${section.schoolClass.name} ${section.name} is full (${enrolled} of ${section.capacity} seats taken).`,
      );
    }
  }

  private async nextRollNumber(tx: Tx, sectionId: string, academicYearId: string): Promise<number> {
    const agg = await tx.enrollment.aggregate({
      where: { sectionId, academicYearId, status: 'ACTIVE' },
      _max: { rollNumber: true },
    });
    return (agg._max.rollNumber ?? 0) + 1;
  }

  async admissionNumber(tx: Tx, organizationId: string, admissionDate: string): Promise<string> {
    const settings = await tx.schoolSettings.findUnique({
      where: { organizationId },
      select: { admissionNumberPrefix: true },
    });
    return nextSequenceNumber(tx, organizationId, settings?.admissionNumberPrefix ?? 'ADM', Number(admissionDate.slice(0, 4)));
  }

  /** Reuse an existing guardian with the same phone and name; otherwise create one. */
  async upsertGuardian(tx: Tx, organizationId: string, input: GuardianInput): Promise<string> {
    const existing = await tx.guardian.findFirst({
      where: {
        organizationId,
        deletedAt: null,
        phone: input.phone,
        firstName: { equals: input.firstName, mode: 'insensitive' },
        lastName: { equals: input.lastName, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await tx.guardian.create({
      data: { ...input, address: input.address, organizationId },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * Create a student with guardians and an active enrollment in one transaction.
   * Shared by direct registration, admission confirmation and CSV import.
   */
  async createInTx(
    tx: Tx,
    organizationId: string,
    input: Omit<CreateStudentInput, 'sectionId'> & { admissionNumber?: string | null },
    section: SectionTarget,
    academicYearId: string,
  ) {
    await this.assertCapacity(tx, section);
    const admissionNumber = input.admissionNumber ?? (await this.admissionNumber(tx, organizationId, input.admissionDate));
    const student = await tx.student.create({
      data: {
        organizationId,
        campusId: section.campusId,
        admissionNumber,
        firstName: input.firstName,
        lastName: input.lastName,
        gender: input.gender,
        dateOfBirth: toDateOnly(input.dateOfBirth),
        nationalId: input.nationalId,
        nationality: input.nationality,
        religion: input.religion,
        email: input.email,
        phone: input.phone,
        address: input.address,
        admissionDate: toDateOnly(input.admissionDate),
        admissionCategoryId: input.admissionCategoryId,
        previousSchool: input.previousSchool ?? undefined,
      },
      select: { id: true, admissionNumber: true, firstName: true, lastName: true, campusId: true },
    });
    const hasPrimary = input.guardians.some((g) => g.isPrimary);
    const linked = new Set<string>();
    for (const [i, g] of input.guardians.entries()) {
      const guardianId = await this.upsertGuardian(tx, organizationId, g.guardian);
      if (linked.has(guardianId)) continue;
      linked.add(guardianId);
      await tx.studentGuardian.create({
        data: {
          studentId: student.id,
          guardianId,
          relationship: g.relationship,
          isPrimary: hasPrimary ? g.isPrimary : i === 0,
          isEmergencyContact: g.isEmergencyContact,
          canPickUp: g.canPickUp,
          receivesCommunication: g.receivesCommunication,
        },
      });
    }
    const enrollment = await tx.enrollment.create({
      data: {
        organizationId,
        campusId: section.campusId,
        studentId: student.id,
        academicYearId,
        classId: section.classId,
        sectionId: section.id,
        rollNumber: input.rollNumber ?? (await this.nextRollNumber(tx, section.id, academicYearId)),
        startDate: toDateOnly(input.admissionDate),
      },
      select: { id: true, rollNumber: true },
    });
    await this.audit.record(
      {
        action: 'ADMIT',
        module: 'students',
        entityType: 'Student',
        entityId: student.id,
        campusId: student.campusId,
        summary: `Registered ${student.firstName} ${student.lastName} (${student.admissionNumber}) in ${section.schoolClass.name} ${section.name}`,
        after: { ...student, enrollment },
      },
      tx,
    );
    return { ...student, enrollmentId: enrollment.id, rollNumber: enrollment.rollNumber };
  }

  async create(viewer: Viewer, input: CreateStudentInput) {
    const orgId = viewer.scope.organizationId;
    if (input.admissionCategoryId) await this.assertLookup(orgId, input.admissionCategoryId);
    return this.prisma.$transaction(async (tx) => {
      const section = await this.sectionFor(tx, orgId, input.sectionId, fullCampusIds(viewer.scope));
      const year = await this.currentAcademicYear(tx, orgId);
      return this.createInTx(tx, orgId, input, section, year.id);
    });
  }

  private async assertLookup(organizationId: string, id: string) {
    const ok = await this.prisma.lookup.count({ where: { id, organizationId, type: 'ADMISSION_CATEGORY' } });
    if (!ok) throw new BadRequestException('Unknown admission category.');
  }

  async update(viewer: Viewer, id: string, input: UpdateStudentInput) {
    await this.findWritable(viewer, id);
    if (input.admissionCategoryId) await this.assertLookup(viewer.scope.organizationId, input.admissionCategoryId);
    const before = await this.prisma.student.findUniqueOrThrow({ where: { id } });
    if (input.dateOfBirth && toDateOnly(input.dateOfBirth) >= before.admissionDate) {
      throw new BadRequestException('Date of birth must be before the admission date.');
    }
    return this.prisma.$transaction(async (tx) => {
      const { dateOfBirth, previousSchool, ...rest } = input;
      const after = await tx.student.update({
        where: { id },
        data: {
          ...rest,
          ...(dateOfBirth ? { dateOfBirth: toDateOnly(dateOfBirth) } : {}),
          ...(previousSchool !== undefined ? { previousSchool: previousSchool ?? undefined } : {}),
        },
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'students',
          entityType: 'Student',
          entityId: id,
          campusId: after.campusId,
          summary: `Updated profile of ${after.firstName} ${after.lastName}`,
          before,
          after,
        },
        tx,
      );
      return presentDateOnly(after);
    });
  }

  async setStatus(viewer: Viewer, id: string, input: SetStudentStatusInput) {
    const student = await this.findWritable(viewer, id);
    if (['WITHDRAWN', 'GRADUATED', 'TRANSFERRED_OUT'].includes(student.status)) {
      throw new BadRequestException('This student has left the school. Their record is read-only.');
    }
    if (student.status === input.status) return student;
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.student.update({ where: { id }, data: { status: input.status }, select: { id: true, status: true } });
      await this.audit.record(
        {
          action: 'STATUS_CHANGED',
          module: 'students',
          entityType: 'Student',
          entityId: id,
          campusId: student.campusId,
          summary: `Status of ${student.firstName} ${student.lastName} changed to ${input.status.toLowerCase()}: ${input.reason}`,
          before: { status: student.status },
          after: { status: input.status, reason: input.reason },
        },
        tx,
      );
      return after;
    });
  }

  // ── Medical (restricted) ───────────────────────────────────────────────────

  async medical(viewer: Viewer, id: string) {
    await this.findVisible(viewer, id);
    return this.prisma.studentMedical.findUnique({ where: { studentId: id } });
  }

  async updateMedical(viewer: Viewer, id: string, input: StudentMedicalInput) {
    const student = await this.findWritable(viewer, id);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.studentMedical.findUnique({ where: { studentId: id } });
      const after = await tx.studentMedical.upsert({
        where: { studentId: id },
        create: { ...input, studentId: id },
        update: input,
      });
      // Medical details are sensitive: audit that they changed, never their values.
      await this.audit.record(
        {
          action: before ? 'UPDATE' : 'CREATE',
          module: 'student_medical',
          entityType: 'StudentMedical',
          entityId: id,
          campusId: student.campusId,
          summary: `Updated medical information of ${student.firstName} ${student.lastName}`,
        },
        tx,
      );
      return after;
    });
  }

  // ── Guardians ──────────────────────────────────────────────────────────────

  async addGuardian(viewer: Viewer, id: string, input: AddStudentGuardianInput) {
    const student = await this.findWritable(viewer, id);
    const orgId = viewer.scope.organizationId;
    return this.prisma.$transaction(async (tx) => {
      let guardianId: string;
      if (input.guardianId) {
        const g = await tx.guardian.findFirst({ where: { id: input.guardianId, organizationId: orgId, deletedAt: null }, select: { id: true } });
        if (!g) throw new BadRequestException('Guardian not found.');
        guardianId = g.id;
      } else {
        guardianId = await this.upsertGuardian(tx, orgId, input.guardian!);
      }
      const exists = await tx.studentGuardian.count({ where: { studentId: id, guardianId } });
      if (exists) throw new ConflictException('This guardian is already linked to the student.');
      const count = await tx.studentGuardian.count({ where: { studentId: id } });
      if (count >= 6) throw new BadRequestException('A student can have at most 6 guardians.');
      const isPrimary = input.isPrimary || count === 0;
      if (isPrimary) await tx.studentGuardian.updateMany({ where: { studentId: id }, data: { isPrimary: false } });
      const link = await tx.studentGuardian.create({
        data: {
          studentId: id,
          guardianId,
          relationship: input.relationship,
          isPrimary,
          isEmergencyContact: input.isEmergencyContact,
          canPickUp: input.canPickUp,
          receivesCommunication: input.receivesCommunication,
        },
        include: { guardian: { select: { firstName: true, lastName: true } } },
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'guardians',
          entityType: 'Guardian',
          entityId: id,
          campusId: student.campusId,
          summary: `Linked guardian ${link.guardian.firstName} ${link.guardian.lastName} to ${student.firstName} ${student.lastName}`,
          after: link,
        },
        tx,
      );
      return link;
    });
  }

  async updateGuardianLink(viewer: Viewer, id: string, guardianId: string, input: GuardianLinkInput) {
    const student = await this.findWritable(viewer, id);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.studentGuardian.findUnique({ where: { studentId_guardianId: { studentId: id, guardianId } } });
      if (!before) throw new NotFoundException('Guardian is not linked to this student.');
      if (before.isPrimary && !input.isPrimary) {
        throw new BadRequestException('Make another guardian primary instead of removing the primary flag.');
      }
      if (input.isPrimary && !before.isPrimary) {
        await tx.studentGuardian.updateMany({ where: { studentId: id }, data: { isPrimary: false } });
      }
      const after = await tx.studentGuardian.update({
        where: { studentId_guardianId: { studentId: id, guardianId } },
        data: input,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'guardians',
          entityType: 'Guardian',
          entityId: id,
          campusId: student.campusId,
          summary: `Updated guardian details of ${student.firstName} ${student.lastName}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async removeGuardian(viewer: Viewer, id: string, guardianId: string) {
    const student = await this.findWritable(viewer, id);
    await this.prisma.$transaction(async (tx) => {
      const links = await tx.studentGuardian.findMany({ where: { studentId: id } });
      const link = links.find((l) => l.guardianId === guardianId);
      if (!link) throw new NotFoundException('Guardian is not linked to this student.');
      if (links.length === 1) throw new BadRequestException('A student must keep at least one guardian.');
      await tx.studentGuardian.delete({ where: { studentId_guardianId: { studentId: id, guardianId } } });
      if (link.isPrimary) {
        const next = links.find((l) => l.guardianId !== guardianId)!;
        await tx.studentGuardian.update({
          where: { studentId_guardianId: { studentId: id, guardianId: next.guardianId } },
          data: { isPrimary: true },
        });
      }
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'guardians',
          entityType: 'Guardian',
          entityId: id,
          campusId: student.campusId,
          summary: `Unlinked a guardian from ${student.firstName} ${student.lastName}`,
          before: link,
        },
        tx,
      );
    });
  }

  // ── Enrollment lifecycle (history is closed, never overwritten) ───────────

  private async activeEnrollment(tx: Tx, studentId: string) {
    const enrollment = await tx.enrollment.findFirst({
      where: { studentId, status: 'ACTIVE' },
      select: {
        id: true,
        academicYearId: true,
        sectionId: true,
        classId: true,
        campusId: true,
        startDate: true,
        rollNumber: true,
        schoolClass: { select: { gradeLevel: true, name: true } },
      },
    });
    if (!enrollment) throw new BadRequestException('This student has no current enrollment.');
    return enrollment;
  }

  private assertEffectiveDate(effectiveDate: string, startDate: Date) {
    if (effectiveDate < fromDateOnly(startDate)) {
      throw new BadRequestException(`The effective date cannot be before the current placement started (${fromDateOnly(startDate)}).`);
    }
  }

  /** Move a student to another section (same or another campus) within the same academic year. */
  async transfer(viewer: Viewer, access: AccessContext, id: string, input: TransferStudentInput) {
    const student = await this.findWritable(viewer, id);
    if (student.status !== 'ACTIVE') throw new BadRequestException('Only active students can be transferred.');
    const orgId = viewer.scope.organizationId;
    return this.prisma.$transaction(async (tx) => {
      const current = await this.activeEnrollment(tx, id);
      this.assertEffectiveDate(input.effectiveDate, current.startDate);
      const target = await this.sectionFor(tx, orgId, input.toSectionId, access.campusesWith('students:edit'));
      if (target.id === current.sectionId) throw new BadRequestException('The student is already in this section.');
      await this.assertCapacity(tx, target);
      await tx.enrollment.update({
        where: { id: current.id },
        data: { status: 'TRANSFERRED', endDate: toDateOnly(input.effectiveDate), endReason: input.reason },
      });
      const next = await tx.enrollment.create({
        data: {
          organizationId: orgId,
          campusId: target.campusId,
          studentId: id,
          academicYearId: current.academicYearId,
          classId: target.classId,
          sectionId: target.id,
          rollNumber: await this.nextRollNumber(tx, target.id, current.academicYearId),
          startDate: toDateOnly(input.effectiveDate),
        },
      });
      if (target.campusId !== student.campusId) {
        await tx.student.update({ where: { id }, data: { campusId: target.campusId } });
      }
      await this.audit.record(
        {
          action: 'TRANSFER',
          module: 'students',
          entityType: 'Student',
          entityId: id,
          campusId: target.campusId,
          summary: `Transferred ${student.firstName} ${student.lastName} to ${target.schoolClass.name} ${target.name}: ${input.reason}`,
          before: { enrollmentId: current.id, sectionId: current.sectionId, campusId: current.campusId },
          after: { enrollmentId: next.id, sectionId: target.id, campusId: target.campusId },
        },
        tx,
      );
      return presentDateOnly(next);
    });
  }

  async withdraw(viewer: Viewer, id: string, input: WithdrawStudentInput) {
    const student = await this.findWritable(viewer, id);
    if (!['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(student.status)) {
      throw new BadRequestException('This student has already left the school.');
    }
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.enrollment.findFirst({ where: { studentId: id, status: 'ACTIVE' }, select: { id: true, startDate: true } });
      if (current) {
        this.assertEffectiveDate(input.effectiveDate, current.startDate);
        await tx.enrollment.update({
          where: { id: current.id },
          data: {
            status: input.status === 'GRADUATED' ? 'COMPLETED' : input.status === 'TRANSFERRED_OUT' ? 'TRANSFERRED' : 'WITHDRAWN',
            endDate: toDateOnly(input.effectiveDate),
            endReason: input.reason,
          },
        });
      }
      const after = await tx.student.update({ where: { id }, data: { status: input.status }, select: { id: true, status: true } });
      await this.audit.record(
        {
          action: 'WITHDRAW',
          module: 'students',
          entityType: 'Student',
          entityId: id,
          campusId: student.campusId,
          summary: `${student.firstName} ${student.lastName} left the school (${input.status.toLowerCase().replace('_', ' ')}): ${input.reason}`,
          before: { status: student.status },
          after: { status: input.status, effectiveDate: input.effectiveDate },
        },
        tx,
      );
      return after;
    });
  }

  /**
   * Year-end promotion of selected students from one section into a section of the next
   * academic year. PROMOTED requires a higher grade level; REPEATED keeps the same class.
   */
  async promote(viewer: Viewer, access: AccessContext, input: PromoteStudentsInput) {
    const orgId = viewer.scope.organizationId;
    const rs = await this.records.resolve(viewer);
    return this.prisma.$transaction(
      async (tx) => {
        const from = await this.sectionFor(tx, orgId, input.fromSectionId, rs.fullCampusIds);
        const to = await this.sectionFor(tx, orgId, input.toSectionId, access.campusesWith('promotions:create'));
        const year = await tx.academicYear.findFirst({
          where: { id: input.toAcademicYearId, organizationId: orgId },
          select: { id: true, startDate: true, endDate: true, name: true },
        });
        if (!year) throw new BadRequestException('Target academic year not found.');
        if (input.outcome === 'PROMOTED' && to.schoolClass.gradeLevel <= from.schoolClass.gradeLevel) {
          throw new BadRequestException('Promotion must move students to a higher class.');
        }
        if (input.outcome === 'REPEATED' && to.classId !== from.classId) {
          throw new BadRequestException('Students repeating the year stay in the same class.');
        }
        const enrollments = await tx.enrollment.findMany({
          where: { sectionId: from.id, status: 'ACTIVE', studentId: { in: input.studentIds } },
          select: { id: true, studentId: true, academicYearId: true, startDate: true, student: { select: { firstName: true, lastName: true, campusId: true } } },
        });
        if (enrollments.length !== input.studentIds.length) {
          throw new BadRequestException('Some selected students are not currently enrolled in the source section.');
        }
        if (enrollments.some((e) => e.academicYearId === year.id)) {
          throw new BadRequestException('Students are already enrolled in the target academic year.');
        }
        for (const e of enrollments) this.assertEffectiveDate(input.effectiveDate, e.startDate);
        await this.assertCapacity(tx, to, enrollments.length);

        let roll = await this.nextRollNumber(tx, to.id, year.id);
        for (const e of enrollments) {
          await tx.enrollment.update({
            where: { id: e.id },
            data: { status: input.outcome, endDate: toDateOnly(input.effectiveDate), endReason: `${input.outcome === 'PROMOTED' ? 'Promoted' : 'Repeating'} into ${year.name}` },
          });
          await tx.enrollment.create({
            data: {
              organizationId: orgId,
              campusId: to.campusId,
              studentId: e.studentId,
              academicYearId: year.id,
              classId: to.classId,
              sectionId: to.id,
              rollNumber: roll++,
              startDate: toDateOnly(input.effectiveDate),
            },
          });
          if (e.student.campusId !== to.campusId) {
            await tx.student.update({ where: { id: e.studentId }, data: { campusId: to.campusId } });
          }
          await this.audit.record(
            {
              action: 'PROMOTE',
              module: 'promotions',
              entityType: 'Student',
              entityId: e.studentId,
              campusId: to.campusId,
              summary: `${input.outcome === 'PROMOTED' ? 'Promoted' : 'Repeating'} ${e.student.firstName} ${e.student.lastName}: ${from.schoolClass.name} ${from.name} → ${to.schoolClass.name} ${to.name} (${year.name})`,
            },
            tx,
          );
        }
        return { count: enrollments.length, outcome: input.outcome, toSectionId: to.id, academicYearId: year.id };
      },
      { timeout: 60_000 },
    );
  }
}
