import { Injectable, NotFoundException } from '@nestjs/common';
import type { ListQuery, UpdateGuardianInput } from '@school/validation';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import { RecordScopeService, type RecordScope, type Viewer } from '../access/record-scope.js';
import { AuditService } from '../audit/audit.service.js';

const GUARDIAN_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  phone: true,
  alternatePhone: true,
  email: true,
  occupation: true,
  nationalId: true,
  address: true,
  createdAt: true,
} as const;

/**
 * Guardians belong to the organization and are visible through the students the viewer can see.
 * Unlinked guardians are visible to users with full campus access (so they can be re-linked).
 */
function guardianWhere(rs: RecordScope): Prisma.GuardianWhereInput {
  const viaStudents: Prisma.GuardianWhereInput = {
    students: { some: { student: RecordScopeService.studentWhere(rs) } },
  };
  return {
    organizationId: rs.organizationId,
    deletedAt: null,
    OR: RecordScopeService.isUnrestricted(rs) ? [viaStudents, { students: { none: {} } }] : [viaStudents],
  };
}

@Injectable()
export class GuardiansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly records: RecordScopeService,
  ) {}

  async list(viewer: Viewer, q: ListQuery) {
    const rs = await this.records.resolve(viewer);
    const where: Prisma.GuardianWhereInput = {
      AND: [guardianWhere(rs), searchWhere(q.search, ['firstName', 'lastName', 'phone', 'email'])],
    };
    const [items, total] = await Promise.all([
      this.prisma.guardian.findMany({
        where,
        select: { ...GUARDIAN_SELECT, _count: { select: { students: true } } },
        orderBy: orderByFor(q, ['firstName', 'lastName', 'createdAt'], [{ firstName: 'asc' }, { lastName: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.guardian.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async get(viewer: Viewer, id: string) {
    const rs = await this.records.resolve(viewer);
    const guardian = await this.prisma.guardian.findFirst({
      where: { AND: [{ id }, guardianWhere(rs)] },
      select: {
        ...GUARDIAN_SELECT,
        students: {
          where: { student: RecordScopeService.studentWhere(rs) },
          select: {
            relationship: true,
            isPrimary: true,
            student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true, status: true } },
          },
        },
      },
    });
    if (!guardian) throw new NotFoundException('Guardian not found.');
    return guardian;
  }

  async update(viewer: Viewer, id: string, input: UpdateGuardianInput) {
    const rs = await this.records.resolve(viewer);
    // Editing needs full access to every student the guardian is linked to.
    const before = await this.prisma.guardian.findFirst({
      where: {
        id,
        organizationId: rs.organizationId,
        deletedAt: null,
        students: { every: { student: { campusId: { in: [...rs.fullCampusIds] } } } },
      },
      select: GUARDIAN_SELECT,
    });
    if (!before) throw new NotFoundException('Guardian not found.');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.guardian.update({ where: { id }, data: input, select: GUARDIAN_SELECT });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'guardians',
          entityType: 'Guardian',
          entityId: id,
          summary: `Updated guardian ${after.firstName} ${after.lastName}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }
}
