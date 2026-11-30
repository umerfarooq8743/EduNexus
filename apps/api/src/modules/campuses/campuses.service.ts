import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CreateCampusInput, ListQuery, UpdateCampusInput } from '@school/validation';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import type { DataScope } from '../access/access-context.js';
import { AuditService } from '../audit/audit.service.js';

const CAMPUS_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  code: true,
  email: true,
  phone: true,
  logoUrl: true,
  address: true,
  capacity: true,
  status: true,
  principalUserId: true,
  administratorUserId: true,
  principal: { select: { id: true, firstName: true, lastName: true } },
  administrator: { select: { id: true, firstName: true, lastName: true } },
  createdAt: true,
  updatedAt: true,
} as const;

/** Visible campuses: org-wide holders see all (incl. inactive), others only their campuses. */
function visibleWhere(scope: DataScope) {
  return scope.organizationWide
    ? { organizationId: scope.organizationId }
    : { organizationId: scope.organizationId, id: { in: [...scope.campusIds] } };
}

@Injectable()
export class CampusesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(scope: DataScope, q: ListQuery) {
    const where = { ...visibleWhere(scope), ...searchWhere(q.search, ['name', 'code']) };
    const [items, total] = await Promise.all([
      this.prisma.campus.findMany({
        where,
        select: { ...CAMPUS_SELECT, _count: { select: { classes: true, sections: true } } },
        orderBy: orderByFor(q, ['name', 'code', 'status', 'createdAt'], [{ name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.campus.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async get(scope: DataScope, id: string) {
    // AND-compose: spreading visibleWhere() would overwrite `id` with the scope's id list.
    const campus = await this.prisma.campus.findFirst({
      where: { AND: [{ id }, visibleWhere(scope)] },
      select: {
        ...CAMPUS_SELECT,
        _count: { select: { classes: true, sections: true, rooms: true, shifts: true } },
      },
    });
    if (!campus) throw new NotFoundException('Campus not found.');
    return campus;
  }

  private async assertOrgUser(
    tx: Tx,
    organizationId: string,
    userId: string | null | undefined,
    label: string,
  ) {
    if (!userId) return;
    const user = await tx.user.findFirst({
      where: { id: userId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!user) throw new BadRequestException(`${label} must be a user of this organization.`);
  }

  async create(scope: DataScope, input: CreateCampusInput) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertOrgUser(tx, scope.organizationId, input.principalUserId, 'Principal');
      await this.assertOrgUser(
        tx,
        scope.organizationId,
        input.administratorUserId,
        'Campus administrator',
      );
      const campus = await tx.campus.create({
        data: { ...input, organizationId: scope.organizationId },
        select: CAMPUS_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'campuses',
          entityType: 'Campus',
          entityId: campus.id,
          campusId: campus.id,
          summary: `Created campus ${campus.name}`,
          after: campus,
        },
        tx,
      );
      return campus;
    });
  }

  async update(scope: DataScope, id: string, input: UpdateCampusInput) {
    const before = await this.get(scope, id);
    if (input.status && input.status !== before.status && !scope.organizationWide) {
      throw new ForbiddenException(
        'Only organization-level administrators can activate or deactivate campuses.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await this.assertOrgUser(tx, scope.organizationId, input.principalUserId, 'Principal');
      await this.assertOrgUser(
        tx,
        scope.organizationId,
        input.administratorUserId,
        'Campus administrator',
      );
      const after = await tx.campus.update({ where: { id }, data: input, select: CAMPUS_SELECT });
      await this.audit.record(
        {
          action:
            input.status && input.status !== before.status
              ? input.status === 'ACTIVE'
                ? 'ACTIVATE'
                : 'DEACTIVATE'
              : 'UPDATE',
          module: 'campuses',
          entityType: 'Campus',
          entityId: id,
          campusId: id,
          summary: `Updated campus ${after.name}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  /** Hard delete only for campuses with no dependent records; otherwise deactivate. */
  async remove(scope: DataScope, id: string) {
    const before = await this.get(scope, id);
    const assignments = await this.prisma.userRole.count({ where: { campusId: id } });
    if (assignments > 0) {
      throw new BadRequestException(
        'This campus has user role assignments. Deactivate it instead.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.campus.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'campuses',
          entityType: 'Campus',
          entityId: id,
          summary: `Deleted campus ${before.name}`,
          before,
        },
        tx,
      );
    });
  }
}
