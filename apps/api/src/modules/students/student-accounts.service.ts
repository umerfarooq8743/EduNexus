import { ConflictException, ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import type { LinkStudentAccountInput } from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';
import type { Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

const ACCOUNT_SELECT = { id: true, email: true, firstName: true, lastName: true, status: true } as const;

/**
 * Links a student record to a sign-in account so the student can use self-service features
 * (quizzes, own results). The account must hold an own-records role (e.g. "Student") at the
 * student's campus: linking grants that account access to this student's records.
 */
@Injectable()
export class StudentAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async manageable(viewer: Viewer, access: AccessContext, studentId: string) {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, organizationId: viewer.scope.organizationId, deletedAt: null, campusId: { in: [...viewer.scope.campusIds] } },
      select: { id: true, campusId: true, firstName: true, lastName: true, admissionNumber: true, userId: true },
    });
    if (!student) throw new NotFoundException('Student not found.');
    if (!fullCampusIds(viewer.scope).includes(student.campusId) || !access.hasAtCampus('users:edit', student.campusId)) {
      throw new ForbiddenException('Linking sign-in accounts needs full access to students and users at this campus.');
    }
    return student;
  }

  async link(viewer: Viewer, access: AccessContext, studentId: string, input: LinkStudentAccountInput) {
    const student = await this.manageable(viewer, access, studentId);
    const user = await this.prisma.user.findFirst({
      where: { email: input.email, deletedAt: null, roles: { some: { organizationId: viewer.scope.organizationId, revokedAt: null } } },
      select: {
        ...ACCOUNT_SELECT,
        studentProfile: { select: { id: true } },
        roles: {
          where: {
            organizationId: viewer.scope.organizationId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            AND: [{ OR: [{ campusId: null }, { campusId: student.campusId }] }],
          },
          select: { role: { select: { dataScope: true } } },
        },
      },
    });
    if (!user) throw new NotFoundException('No user with this email belongs to your organization. Invite the student first.');
    if (!user.roles.some((r) => r.role.dataScope === 'OWN_RECORDS')) {
      throw new BadRequestException('This account needs a self-service role such as "Student" at the student\'s campus.');
    }
    if (user.roles.some((r) => r.role.dataScope !== 'OWN_RECORDS')) {
      throw new BadRequestException('Staff accounts cannot be linked to a student record.');
    }
    if (user.studentProfile && user.studentProfile.id !== student.id) throw new ConflictException('This account is already linked to another student.');
    if (student.userId === user.id) return { account: this.strip(user) };
    if (student.userId) throw new ConflictException('This student is already linked to another account. Unlink it first.');

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.student.updateMany({ where: { id: student.id, userId: null }, data: { userId: user.id } });
      if (updated.count === 0) throw new ConflictException('This student was linked by someone else just now.');
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'students',
          entityType: 'Student',
          entityId: student.id,
          campusId: student.campusId,
          summary: `Sign-in account ${user.email} linked to ${student.firstName} ${student.lastName} (${student.admissionNumber})`,
        },
        tx,
      );
    });
    return { account: this.strip(user) };
  }

  async unlink(viewer: Viewer, access: AccessContext, studentId: string) {
    const student = await this.manageable(viewer, access, studentId);
    if (!student.userId) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.student.update({ where: { id: student.id }, data: { userId: null } });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'students',
          entityType: 'Student',
          entityId: student.id,
          campusId: student.campusId,
          summary: `Sign-in account unlinked from ${student.firstName} ${student.lastName} (${student.admissionNumber})`,
        },
        tx,
      );
    });
  }

  private strip(user: { id: string; email: string; firstName: string; lastName: string; status: string }) {
    return { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, status: user.status };
  }
}
