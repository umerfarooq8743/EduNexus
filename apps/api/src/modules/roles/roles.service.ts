import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { describePermission, type PermissionKey } from '@school/shared';
import type {
  CloneRoleInput,
  CreateRoleInput,
  ListQuery,
  UpdateRoleInput,
} from '@school/validation';
import { PrismaService } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { missingPermissionsForRoleDefinition } from '../access/grant-policy.js';
import { AuditService } from '../audit/audit.service.js';

const ROLE_SELECT = {
  id: true,
  name: true,
  description: true,
  systemKey: true,
  isSystem: true,
  defaultScope: true,
  dataScope: true,
  createdAt: true,
  updatedAt: true,
} as const;

function assertNoEscalation(access: AccessContext, permissions: PermissionKey[]) {
  const missing = missingPermissionsForRoleDefinition(access, permissions);
  if (missing.length) {
    throw new ForbiddenException(
      `You cannot grant permissions you do not hold organization-wide: ${missing.slice(0, 5).map(describePermission).join(', ')}${missing.length > 5 ? '…' : ''}`,
    );
  }
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(scope: DataScope, q: ListQuery) {
    const where = {
      organizationId: scope.organizationId,
      deletedAt: null,
      ...searchWhere(q.search, ['name', 'description']),
    };
    const [rows, total] = await Promise.all([
      this.prisma.role.findMany({
        where,
        select: {
          ...ROLE_SELECT,
          _count: { select: { permissions: true, assignments: { where: { revokedAt: null } } } },
        },
        orderBy: orderByFor(q, ['name', 'createdAt'], [{ isSystem: 'desc' }, { name: 'asc' }]),
        ...pageArgs(q),
      }),
      this.prisma.role.count({ where }),
    ]);
    const items = rows.map(({ _count, ...r }) => ({
      ...r,
      permissionCount: _count.permissions,
      activeAssignmentCount: _count.assignments,
    }));
    return paginated(items, total, q);
  }

  async get(scope: DataScope, id: string) {
    const role = await this.prisma.role.findFirst({
      where: { id, organizationId: scope.organizationId, deletedAt: null },
      select: {
        ...ROLE_SELECT,
        permissions: { select: { permissionKey: true }, orderBy: { permissionKey: 'asc' } },
        _count: { select: { assignments: { where: { revokedAt: null } } } },
      },
    });
    if (!role) throw new NotFoundException('Role not found.');
    const { permissions, _count, ...rest } = role;
    return {
      ...rest,
      permissions: permissions.map((p) => p.permissionKey as PermissionKey),
      activeAssignmentCount: _count.assignments,
    };
  }

  async create(scope: DataScope, access: AccessContext, input: CreateRoleInput) {
    assertNoEscalation(access, input.permissions);
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          organizationId: scope.organizationId,
          name: input.name,
          description: input.description,
          defaultScope: input.defaultScope,
          dataScope: input.dataScope,
          isSystem: false,
          permissions: {
            createMany: { data: input.permissions.map((permissionKey) => ({ permissionKey })) },
          },
        },
        select: ROLE_SELECT,
      });
      await this.audit.record(
        {
          action: 'CREATE',
          module: 'roles',
          entityType: 'Role',
          entityId: role.id,
          summary: `Created role ${role.name}`,
          after: { ...role, permissions: input.permissions },
        },
        tx,
      );
      return { ...role, permissions: input.permissions };
    });
  }

  async update(scope: DataScope, access: AccessContext, id: string, input: UpdateRoleInput) {
    const before = await this.get(scope, id);
    if (before.isSystem) {
      throw new BadRequestException(
        'System roles are managed automatically. Clone this role to customise it.',
      );
    }
    if (input.permissions) {
      // Only newly added permissions must be held; removing access is always allowed.
      const added = input.permissions.filter((p) => !before.permissions.includes(p));
      assertNoEscalation(access, added);
    }
    return this.prisma.$transaction(async (tx) => {
      const { permissions, ...fields } = input;
      const role = await tx.role.update({ where: { id }, data: fields, select: ROLE_SELECT });
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        if (permissions.length) {
          await tx.rolePermission.createMany({
            data: permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
          });
        }
      }
      const after = { ...role, permissions: permissions ?? before.permissions };
      await this.audit.record(
        {
          action: permissions ? 'PERMISSIONS_CHANGED' : 'UPDATE',
          module: 'roles',
          entityType: 'Role',
          entityId: id,
          summary: `Updated role ${role.name}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async clone(scope: DataScope, access: AccessContext, id: string, input: CloneRoleInput) {
    const source = await this.get(scope, id);
    return this.create(scope, access, {
      name: input.name,
      description: source.description
        ? `Copy of ${source.name}: ${source.description}`.slice(0, 300)
        : `Copy of ${source.name}`,
      defaultScope: source.defaultScope,
      dataScope: source.dataScope,
      permissions: source.permissions,
    });
  }

  async remove(scope: DataScope, id: string) {
    const role = await this.get(scope, id);
    if (role.isSystem) throw new BadRequestException('System roles cannot be deleted.');
    if (role.activeAssignmentCount > 0) {
      throw new ConflictException(
        'This role is assigned to users. Remove those assignments first.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Soft delete keeps historical assignments meaningful; free the name for reuse.
      await tx.role.update({
        where: { id },
        data: { deletedAt: new Date(), name: `${role.name} (deleted ${Date.now()})`.slice(0, 80) },
      });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'roles',
          entityType: 'Role',
          entityId: id,
          summary: `Deleted role ${role.name}`,
          before: role,
        },
        tx,
      );
    });
  }

  async assignments(scope: DataScope, id: string) {
    await this.get(scope, id);
    return this.prisma.userRole.findMany({
      where: { roleId: id, revokedAt: null, user: { deletedAt: null } },
      select: {
        id: true,
        campusId: true,
        expiresAt: true,
        createdAt: true,
        campus: { select: { name: true } },
        user: { select: { id: true, firstName: true, lastName: true, email: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }
}
