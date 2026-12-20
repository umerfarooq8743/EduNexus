import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canTransitionApplication, type ApplicationStatus, type PermissionKey } from '@school/shared';
import type {
  AdmitApplicationInput,
  ApplicationDecisionInput,
  ApplicationInput,
  ApplicationListQuery,
  EnquiryInput,
  EnquiryListQuery,
  UpdateApplicationInput,
  UpdateEnquiryInput,
} from '@school/validation';
import { applicationGuardianSchema } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { presentDateOnly, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationEvents } from '../notifications/notification-events.js';
import { StudentsService } from '../students/students.service.js';

const ENQUIRY_SELECT = {
  id: true,
  campusId: true,
  classId: true,
  studentName: true,
  guardianName: true,
  phone: true,
  email: true,
  source: true,
  status: true,
  followUpDate: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  campus: { select: { id: true, name: true, code: true } },
  schoolClass: { select: { id: true, name: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { applications: true } },
} as const satisfies Prisma.AdmissionEnquirySelect;

const APPLICATION_SELECT = {
  id: true,
  applicationNumber: true,
  status: true,
  campusId: true,
  academicYearId: true,
  classId: true,
  enquiryId: true,
  firstName: true,
  lastName: true,
  gender: true,
  dateOfBirth: true,
  admissionCategoryId: true,
  previousSchool: true,
  address: true,
  guardian: true,
  notes: true,
  decisionReason: true,
  reviewedAt: true,
  studentId: true,
  createdAt: true,
  updatedAt: true,
  campus: { select: { id: true, name: true, code: true } },
  academicYear: { select: { id: true, name: true } },
  schoolClass: { select: { id: true, name: true, gradeLevel: true } },
  admissionCategory: { select: { id: true, label: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
  student: { select: { id: true, admissionNumber: true } },
} as const satisfies Prisma.AdmissionApplicationSelect;

/** Permission needed to move an application into each status. */
const DECISION_PERMISSION: Record<Exclude<ApplicationStatus, 'SUBMITTED' | 'ADMITTED'>, PermissionKey> = {
  UNDER_REVIEW: 'admissions:edit',
  WAITLISTED: 'admissions:approve',
  APPROVED: 'admissions:approve',
  REJECTED: 'admissions:reject',
  WITHDRAWN: 'admissions:edit',
};

const EDITABLE: ApplicationStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'WAITLISTED'];

@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly events: NotificationEvents,
  ) {}

  private assertCampus(scope: DataScope, campusId: string) {
    if (!fullCampusIds(scope).includes(campusId)) {
      throw new ForbiddenException('You do not have access to this campus.');
    }
  }

  private async assertClass(tx: Tx, organizationId: string, campusId: string, classId: string | null) {
    if (!classId) return;
    const ok = await tx.schoolClass.count({ where: { id: classId, organizationId, campusId } });
    if (!ok) throw new BadRequestException('The selected class does not belong to this campus.');
  }

  // ── Enquiries ──────────────────────────────────────────────────────────────

  async listEnquiries(scope: DataScope, q: EnquiryListQuery) {
    const where: Prisma.AdmissionEnquiryWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: [...scope.campusIds] },
      ...(q.campusId ? { AND: [{ campusId: q.campusId }] } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { studentName: { contains: q.search, mode: 'insensitive' } },
              { guardianName: { contains: q.search, mode: 'insensitive' } },
              { phone: { contains: q.search } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.admissionEnquiry.findMany({
        where,
        select: ENQUIRY_SELECT,
        orderBy: orderByFor(q, ['createdAt', 'followUpDate', 'studentName', 'status'], [{ createdAt: 'desc' }]),
        ...pageArgs(q),
      }),
      this.prisma.admissionEnquiry.count({ where }),
    ]);
    return paginated(presentDateOnly(items), total, q);
  }

  async getEnquiry(scope: DataScope, id: string) {
    const enquiry = await this.prisma.admissionEnquiry.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: [...scope.campusIds] } },
      select: {
        ...ENQUIRY_SELECT,
        applications: { select: { id: true, applicationNumber: true, status: true, firstName: true, lastName: true } },
      },
    });
    if (!enquiry) throw new NotFoundException('Enquiry not found.');
    return presentDateOnly(enquiry);
  }

  async createEnquiry(scope: DataScope, userId: string, input: EnquiryInput) {
    this.assertCampus(scope, input.campusId);
    return this.prisma.$transaction(async (tx) => {
      await this.assertClass(tx, scope.organizationId, input.campusId, input.classId);
      const enquiry = await tx.admissionEnquiry.create({
        data: {
          ...input,
          followUpDate: input.followUpDate ? toDateOnly(input.followUpDate) : null,
          status: input.followUpDate ? 'FOLLOW_UP' : 'NEW',
          organizationId: scope.organizationId,
          assignedToId: userId,
        },
        select: ENQUIRY_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'admissions',
          entityType: 'AdmissionEnquiry',
          entityId: enquiry.id,
          campusId: enquiry.campusId,
          summary: `New admission enquiry for ${enquiry.studentName}`,
          after: enquiry,
        },
        tx,
      );
      return presentDateOnly(enquiry);
    });
  }

  async updateEnquiry(scope: DataScope, id: string, input: UpdateEnquiryInput) {
    const before = await this.getEnquiry(scope, id);
    this.assertCampus(scope, before.campusId);
    if (input.status === 'CONVERTED' && before._count.applications === 0) {
      throw new BadRequestException('Create an application to convert this enquiry.');
    }
    return this.prisma.$transaction(async (tx) => {
      if (input.classId !== undefined) await this.assertClass(tx, scope.organizationId, before.campusId, input.classId);
      const { followUpDate, ...rest } = input;
      const after = await tx.admissionEnquiry.update({
        where: { id },
        data: {
          ...rest,
          ...(followUpDate !== undefined ? { followUpDate: followUpDate ? toDateOnly(followUpDate) : null } : {}),
        },
        select: ENQUIRY_SELECT,
      });
      await this.audit.record(
        {
          action: input.status && input.status !== before.status ? 'STATUS_CHANGED' : 'UPDATE',
          module: 'admissions',
          entityType: 'AdmissionEnquiry',
          entityId: id,
          campusId: after.campusId,
          summary: `Updated enquiry for ${after.studentName}`,
          before,
          after,
        },
        tx,
      );
      return presentDateOnly(after);
    });
  }

  async removeEnquiry(scope: DataScope, id: string) {
    const before = await this.getEnquiry(scope, id);
    this.assertCampus(scope, before.campusId);
    if (before._count.applications > 0) {
      throw new ConflictException('This enquiry has applications. Close it instead of deleting it.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.admissionEnquiry.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'admissions',
          entityType: 'AdmissionEnquiry',
          entityId: id,
          campusId: before.campusId,
          summary: `Deleted enquiry for ${before.studentName}`,
          before,
        },
        tx,
      );
    });
  }

  // ── Applications ───────────────────────────────────────────────────────────

  async listApplications(scope: DataScope, q: ApplicationListQuery) {
    const words = q.search?.split(/\s+/).filter(Boolean).slice(0, 4) ?? [];
    const where: Prisma.AdmissionApplicationWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: [...scope.campusIds] },
      ...(q.campusId ? { AND: [{ campusId: q.campusId }] } : {}),
      ...(q.academicYearId ? { academicYearId: q.academicYearId } : {}),
      ...(q.classId ? { classId: q.classId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { applicationNumber: { contains: q.search, mode: 'insensitive' } },
              {
                AND: words.map((w) => ({
                  OR: [
                    { firstName: { contains: w, mode: 'insensitive' as const } },
                    { lastName: { contains: w, mode: 'insensitive' as const } },
                  ],
                })),
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.admissionApplication.findMany({
        where,
        select: APPLICATION_SELECT,
        orderBy: orderByFor(q, ['createdAt', 'applicationNumber', 'firstName', 'status'], [{ createdAt: 'desc' }]),
        ...pageArgs(q),
      }),
      this.prisma.admissionApplication.count({ where }),
    ]);
    return paginated(presentDateOnly(items), total, q);
  }

  /** Counts per status for the pipeline header. */
  async pipeline(scope: DataScope) {
    const rows = await this.prisma.admissionApplication.groupBy({
      by: ['status'],
      where: { organizationId: scope.organizationId, campusId: { in: [...scope.campusIds] } },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }

  async getApplication(scope: DataScope, id: string) {
    const app = await this.prisma.admissionApplication.findFirst({
      where: { id, organizationId: scope.organizationId, campusId: { in: [...scope.campusIds] } },
      select: { ...APPLICATION_SELECT, enquiry: { select: { id: true, studentName: true, source: true } } },
    });
    if (!app) throw new NotFoundException('Application not found.');
    return presentDateOnly(app);
  }

  private async validateApplicationRefs(
    tx: Tx,
    organizationId: string,
    campusId: string,
    input: { academicYearId?: string; classId?: string; admissionCategoryId?: string | null },
  ) {
    if (input.academicYearId) {
      const ok = await tx.academicYear.count({ where: { id: input.academicYearId, organizationId, isActive: true } });
      if (!ok) throw new BadRequestException('Academic year not found.');
    }
    if (input.classId) await this.assertClass(tx, organizationId, campusId, input.classId);
    if (input.admissionCategoryId) {
      const ok = await tx.lookup.count({ where: { id: input.admissionCategoryId, organizationId, type: 'ADMISSION_CATEGORY' } });
      if (!ok) throw new BadRequestException('Unknown admission category.');
    }
  }

  async createApplication(scope: DataScope, input: ApplicationInput) {
    this.assertCampus(scope, input.campusId);
    return this.prisma.$transaction(async (tx) => {
      await this.validateApplicationRefs(tx, scope.organizationId, input.campusId, input);
      if (input.enquiryId) {
        const enquiry = await tx.admissionEnquiry.findFirst({
          where: { id: input.enquiryId, organizationId: scope.organizationId, campusId: input.campusId },
          select: { id: true },
        });
        if (!enquiry) throw new BadRequestException('The enquiry does not belong to this campus.');
        await tx.admissionEnquiry.update({ where: { id: enquiry.id }, data: { status: 'CONVERTED' } });
      }
      const applicationNumber = await nextSequenceNumber(tx, scope.organizationId, 'APP', new Date().getUTCFullYear());
      const app = await tx.admissionApplication.create({
        data: {
          ...input,
          organizationId: scope.organizationId,
          applicationNumber,
          dateOfBirth: toDateOnly(input.dateOfBirth),
          previousSchool: input.previousSchool ?? undefined,
        },
        select: APPLICATION_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'admissions',
          entityType: 'AdmissionApplication',
          entityId: app.id,
          campusId: app.campusId,
          summary: `Application ${app.applicationNumber} submitted for ${app.firstName} ${app.lastName}`,
          after: app,
        },
        tx,
      );
      return presentDateOnly(app);
    });
  }

  async updateApplication(scope: DataScope, id: string, input: UpdateApplicationInput) {
    const before = await this.getApplication(scope, id);
    this.assertCampus(scope, before.campusId);
    if (!EDITABLE.includes(before.status)) {
      throw new BadRequestException('Only open applications can be edited.');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.validateApplicationRefs(tx, scope.organizationId, before.campusId, input);
      const { dateOfBirth, previousSchool, ...rest } = input;
      const after = await tx.admissionApplication.update({
        where: { id },
        data: {
          ...rest,
          ...(dateOfBirth ? { dateOfBirth: toDateOnly(dateOfBirth) } : {}),
          ...(previousSchool !== undefined ? { previousSchool: previousSchool ?? undefined } : {}),
        },
        select: APPLICATION_SELECT,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'admissions',
          entityType: 'AdmissionApplication',
          entityId: id,
          campusId: after.campusId,
          summary: `Updated application ${after.applicationNumber}`,
          before,
          after,
        },
        tx,
      );
      return presentDateOnly(after);
    });
  }

  /**
   * Review decision. The state machine is enforced (APPLICATION_TRANSITIONS), each target status
   * needs its own permission at the application's campus, and the update is conditional on the
   * current status so concurrent decisions cannot both succeed.
   */
  async decide(scope: DataScope, access: AccessContext, userId: string, id: string, input: ApplicationDecisionInput) {
    const app = await this.getApplication(scope, id);
    const required = DECISION_PERMISSION[input.status];
    if (!access.hasAtCampus(required, app.campusId)) {
      throw new ForbiddenException('You do not have permission to make this decision.');
    }
    if (!canTransitionApplication(app.status, input.status)) {
      throw new BadRequestException(`An application that is ${app.status.toLowerCase().replace('_', ' ')} cannot be moved to ${input.status.toLowerCase().replace('_', ' ')}.`);
    }
    const done = await this.prisma.$transaction(async (tx) => {
      const res = await tx.admissionApplication.updateMany({
        where: { id, status: app.status },
        data: { status: input.status, decisionReason: input.reason, reviewedById: userId, reviewedAt: new Date() },
      });
      if (res.count === 0) throw new ConflictException('This application was changed by someone else. Refresh and try again.');
      await this.audit.record(
        {
          action: 'STATUS_CHANGED',
          module: 'admissions',
          entityType: 'AdmissionApplication',
          entityId: id,
          campusId: app.campusId,
          summary: `Application ${app.applicationNumber}: ${app.status.toLowerCase()} → ${input.status.toLowerCase()}${input.reason ? ` (${input.reason})` : ''}`,
          before: { status: app.status },
          after: { status: input.status, reason: input.reason },
        },
        tx,
      );
      return { id, status: input.status };
    });
    if (input.status === 'APPROVED') this.events.fire('Admission', () => this.events.admissionApproved(id));
    return done;
  }

  /** Confirm admission: registers the student, guardian and enrollment from an approved application. */
  async admit(scope: DataScope, id: string, input: AdmitApplicationInput) {
    const app = await this.getApplication(scope, id);
    this.assertCampus(scope, app.campusId);
    if (app.status !== 'APPROVED') throw new BadRequestException('Only approved applications can be admitted.');
    const guardian = applicationGuardianSchema.parse(app.guardian);
    return this.prisma.$transaction(async (tx) => {
      const section = await tx.section.findFirst({
        where: { id: input.sectionId, organizationId: scope.organizationId, campusId: app.campusId, isActive: true },
        select: {
          id: true,
          campusId: true,
          classId: true,
          capacity: true,
          name: true,
          schoolClass: { select: { name: true, gradeLevel: true } },
        },
      });
      if (!section) throw new BadRequestException('Section not found at this campus.');
      if (section.classId !== app.classId) {
        throw new BadRequestException(`Choose a section of ${app.schoolClass.name}, the class applied for.`);
      }
      if (input.admissionDate <= app.dateOfBirth) {
        throw new BadRequestException('Admission date must be after the date of birth.');
      }
      const claimed = await tx.admissionApplication.updateMany({
        where: { id, status: 'APPROVED' },
        data: { status: 'ADMITTED' },
      });
      if (claimed.count === 0) throw new ConflictException('This application has already been processed.');
      const { relationship, ...guardianData } = guardian;
      const student = await this.students.createInTx(
        tx,
        scope.organizationId,
        {
          firstName: app.firstName,
          lastName: app.lastName,
          gender: app.gender,
          dateOfBirth: app.dateOfBirth,
          admissionDate: input.admissionDate,
          rollNumber: input.rollNumber,
          admissionCategoryId: app.admissionCategoryId,
          previousSchool: (app.previousSchool as never) ?? null,
          address: app.address as never,
          nationalId: null,
          nationality: null,
          religion: null,
          email: null,
          phone: null,
          guardians: [
            {
              relationship,
              isPrimary: true,
              isEmergencyContact: true,
              canPickUp: true,
              receivesCommunication: true,
              guardian: guardianData,
            },
          ],
        },
        section,
        app.academicYearId,
      );
      await tx.admissionApplication.update({ where: { id }, data: { studentId: student.id } });
      if (app.enquiryId) {
        await tx.admissionEnquiry.update({ where: { id: app.enquiryId }, data: { status: 'CONVERTED' } });
      }
      await this.audit.record(
        {
          action: 'ADMIT',
          module: 'admissions',
          entityType: 'AdmissionApplication',
          entityId: id,
          campusId: app.campusId,
          summary: `Application ${app.applicationNumber} admitted as ${student.admissionNumber}`,
          after: { studentId: student.id, admissionNumber: student.admissionNumber },
        },
        tx,
      );
      return student;
    });
  }
}
