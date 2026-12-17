import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EMPLOYEE_STATUS_LABELS, LEFT_STATUSES, employeeName } from '@school/shared';
import type { EmployeeInput, EmployeeListQuery, EmployeeStatusInput, UpdateEmployeeInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, present, toDateOnly } from '../../common/dates.js';
import { orderByFor, pageArgs, paginated } from '../../common/pagination.js';
import { nextSequenceNumber } from '../../common/sequence.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertHrCampus, hrCampuses } from './hr.helpers.js';

type Tx = Prisma.TransactionClient;

const EMPLOYEE_LIST_SELECT = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  gender: true,
  email: true,
  phone: true,
  employmentType: true,
  status: true,
  joinDate: true,
  leftOn: true,
  campusId: true,
  userId: true,
  campus: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  designation: { select: { id: true, name: true, isTeaching: true } },
} as const satisfies Prisma.EmployeeSelect;

/** Fields recorded in the audit log (personal identifiers such as national ID, birth date and address are left out). */
const auditView = (e: { employeeNumber: string; firstName: string; lastName: string; campusId: string; departmentId: string | null; designationId: string | null; employmentType: string; status: string; joinDate: Date; userId: string | null }) => ({
  employeeNumber: e.employeeNumber,
  name: employeeName(e),
  campusId: e.campusId,
  departmentId: e.departmentId,
  designationId: e.designationId,
  employmentType: e.employmentType,
  status: e.status,
  joinDate: fromDateOnly(e.joinDate),
  userId: e.userId,
});

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Lookups for employee forms. Linkable sign-in accounts are only listed to those who can add employees. */
  async options(scope: DataScope, access: AccessContext) {
    const campusIds = hrCampuses(scope);
    const canLink = access.hasAny('employees:create') || access.hasAny('employees:edit');
    const [campuses, departments, designations, users] = await Promise.all([
      this.prisma.campus.findMany({ where: { id: { in: campusIds } }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
      this.prisma.department.findMany({ where: { organizationId: scope.organizationId, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.designation.findMany({ where: { organizationId: scope.organizationId, isActive: true }, select: { id: true, name: true, departmentId: true, isTeaching: true }, orderBy: { name: 'asc' } }),
      canLink
        ? this.prisma.user.findMany({
            where: { organizationId: scope.organizationId, deletedAt: null, isPlatformAdmin: false, employeeProfile: { is: null }, studentProfile: { is: null } },
            select: { id: true, firstName: true, lastName: true, email: true },
            orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
            take: 500,
          })
        : Promise.resolve([]),
    ]);
    return { campuses, departments, designations, users };
  }

  async list(scope: DataScope, q: EmployeeListQuery) {
    const where: Prisma.EmployeeWhereInput = {
      organizationId: scope.organizationId,
      campusId: { in: hrCampuses(scope, q.campusId) },
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.designationId ? { designationId: q.designationId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.employmentType ? { employmentType: q.employmentType } : {}),
      ...(q.search
        ? {
            OR: [
              { firstName: { contains: q.search, mode: 'insensitive' } },
              { lastName: { contains: q.search, mode: 'insensitive' } },
              { employeeNumber: { contains: q.search, mode: 'insensitive' } },
              { email: { contains: q.search, mode: 'insensitive' } },
              { phone: { contains: q.search } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        select: EMPLOYEE_LIST_SELECT,
        orderBy: orderByFor(q, ['employeeNumber', 'firstName', 'lastName', 'joinDate', 'status'], [{ firstName: 'asc' }, { lastName: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.employee.count({ where }),
    ]);
    return paginated(present(items), total, q);
  }

  private async find(scope: DataScope, id: string) {
    const e = await this.prisma.employee.findFirst({ where: { id, organizationId: scope.organizationId, campusId: { in: hrCampuses(scope) } } });
    if (!e) throw new NotFoundException('Employee not found.');
    return e;
  }

  async get(scope: DataScope, access: AccessContext, id: string) {
    const base = await this.find(scope, id);
    const e = await this.prisma.employee.findUniqueOrThrow({
      where: { id },
      include: {
        campus: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true, isTeaching: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true, status: true } },
      },
    });
    const at = (p: Parameters<AccessContext['hasAtCampus']>[0]) => access.hasAtCampus(p, base.campusId);
    return present({
      ...e,
      canEdit: at('employees:edit'),
      canDelete: at('employees:delete'),
      canViewPay: at('payroll:view'),
      canEditPay: at('payroll:edit'),
      canViewAttendance: at('staff_attendance:view'),
      canViewLeave: at('leave:view'),
    });
  }

  private async checkRefs(tx: Tx, organizationId: string, input: { departmentId?: string | null; designationId?: string | null; userId?: string | null }, employeeId?: string) {
    if (input.departmentId && !(await tx.department.findFirst({ where: { id: input.departmentId, organizationId }, select: { id: true } }))) {
      throw new BadRequestException('Choose a valid department.');
    }
    if (input.designationId && !(await tx.designation.findFirst({ where: { id: input.designationId, organizationId }, select: { id: true } }))) {
      throw new BadRequestException('Choose a valid designation.');
    }
    if (input.userId) {
      const u = await tx.user.findFirst({
        where: { id: input.userId, organizationId, deletedAt: null, isPlatformAdmin: false },
        select: { id: true, studentProfile: { select: { id: true } }, employeeProfile: { select: { id: true } } },
      });
      if (!u || u.studentProfile) throw new BadRequestException('Choose a valid staff sign-in account.');
      if (u.employeeProfile && u.employeeProfile.id !== employeeId) throw new ConflictException('That sign-in account is already linked to another employee.');
    }
  }

  async create(scope: DataScope, input: EmployeeInput) {
    assertHrCampus(scope, input.campusId);
    return this.prisma.$transaction(async (tx) => {
      await this.checkRefs(tx, scope.organizationId, input);
      const settings = await tx.schoolSettings.findUnique({ where: { organizationId: scope.organizationId }, select: { employeeNumberPrefix: true } });
      const employeeNumber = await nextSequenceNumber(tx, scope.organizationId, settings?.employeeNumberPrefix ?? 'EMP', Number(input.joinDate.slice(0, 4)));
      const e = await tx.employee.create({
        data: {
          organizationId: scope.organizationId,
          employeeNumber,
          ...input,
          dateOfBirth: input.dateOfBirth ? toDateOnly(input.dateOfBirth) : null,
          joinDate: toDateOnly(input.joinDate),
        },
      });
      await this.audit.record(
        { action: 'CREATE', module: 'employees', entityType: 'Employee', entityId: e.id, campusId: e.campusId, summary: `Added employee ${employeeName(e)} (${e.employeeNumber})`, after: auditView(e) },
        tx,
      );
      return present(e);
    });
  }

  async update(scope: DataScope, id: string, input: UpdateEmployeeInput) {
    const before = await this.find(scope, id);
    if (input.campusId && input.campusId !== before.campusId) assertHrCampus(scope, input.campusId);
    if (input.joinDate && before.leftOn && input.joinDate > fromDateOnly(before.leftOn)) {
      throw new BadRequestException('The joining date must be before the leaving date.');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.checkRefs(tx, scope.organizationId, input, id);
      const e = await tx.employee.update({
        where: { id },
        data: {
          ...input,
          ...(input.dateOfBirth !== undefined ? { dateOfBirth: input.dateOfBirth ? toDateOnly(input.dateOfBirth) : null } : {}),
          ...(input.joinDate ? { joinDate: toDateOnly(input.joinDate) } : {}),
        },
      });
      const changed = Object.keys(input).filter((k) => input[k as keyof UpdateEmployeeInput] !== undefined);
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'employees',
          entityType: 'Employee',
          entityId: id,
          campusId: e.campusId,
          summary: `Updated employee ${employeeName(e)} (${changed.join(', ')})`,
          before: auditView(before),
          after: auditView(e),
        },
        tx,
      );
      return present(e);
    });
  }

  async setStatus(scope: DataScope, id: string, input: EmployeeStatusInput) {
    const e = await this.find(scope, id);
    if (e.status === input.status) throw new ConflictException(`The employee is already ${EMPLOYEE_STATUS_LABELS[input.status].toLowerCase()}.`);
    const leaving = LEFT_STATUSES.includes(input.status);
    if (leaving && input.leftOn! < fromDateOnly(e.joinDate)) throw new BadRequestException('The last working day cannot be before the joining date.');
    return this.prisma.$transaction(async (tx) => {
      // Conditional update: a concurrent change of status gets a 409 instead of being overwritten.
      const res = await tx.employee.updateMany({
        where: { id, status: e.status },
        data: {
          status: input.status,
          leftOn: leaving ? toDateOnly(input.leftOn!) : null,
          leftReason: leaving ? input.reason : null,
        },
      });
      if (res.count === 0) throw new ConflictException('The employee was changed by someone else. Reload and try again.');
      const note = input.reason ? `: ${input.reason}` : '';
      await this.audit.record(
        {
          action: 'STATUS_CHANGED',
          module: 'employees',
          entityType: 'Employee',
          entityId: id,
          campusId: e.campusId,
          summary: `${employeeName(e)}: ${EMPLOYEE_STATUS_LABELS[e.status]} → ${EMPLOYEE_STATUS_LABELS[input.status]}${leaving ? ` from ${input.leftOn}` : ''}${note}`,
          before: { status: e.status },
          after: { status: input.status, leftOn: input.leftOn ?? null },
        },
        tx,
      );
      return present(await tx.employee.findUniqueOrThrow({ where: { id } }));
    });
  }

  /** Only employees with no history can be deleted; everyone else is given a leaving status instead. */
  async remove(scope: DataScope, id: string) {
    const e = await this.find(scope, id);
    const used = await this.prisma.employee.findUniqueOrThrow({
      where: { id },
      select: { _count: { select: { attendance: true, leaveRequests: true, salaries: true, payslips: true } } },
    });
    const c = used._count;
    if (c.attendance || c.leaveRequests || c.salaries || c.payslips) {
      throw new ConflictException('This employee has attendance, leave, salary or payroll history. Record that they left instead.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.delete({ where: { id } });
      await this.audit.record({ action: 'DELETE', module: 'employees', entityType: 'Employee', entityId: id, campusId: e.campusId, summary: `Deleted employee ${employeeName(e)} (${e.employeeNumber})` }, tx);
    });
  }
}
