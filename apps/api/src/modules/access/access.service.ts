import { Injectable } from '@nestjs/common';
import { isPermissionKey, type PermissionKey } from '@school/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { AccessContext, type Grant } from './access-context.js';

@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Build the authorization context for a user from active (non-revoked, non-expired)
   * role assignments of non-deleted roles, scoped to active campuses.
   *
   * @param actingOrganizationId platform admins may act inside a chosen organization.
   */
  async buildContext(
    user: { id: string; organizationId: string | null; isPlatformAdmin: boolean },
    actingOrganizationId?: string,
  ): Promise<AccessContext> {
    const organizationId = user.isPlatformAdmin
      ? (actingOrganizationId ?? user.organizationId)
      : user.organizationId;
    const now = new Date();

    const [assignments, campuses] = await Promise.all([
      this.prisma.userRole.findMany({
        where: {
          userId: user.id,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          role: { deletedAt: null },
        },
        select: {
          roleId: true,
          campusId: true,
          role: {
            select: {
              name: true,
              dataScope: true,
              permissions: { select: { permissionKey: true } },
            },
          },
        },
      }),
      organizationId
        ? this.prisma.campus.findMany({
            where: { organizationId, status: 'ACTIVE' },
            select: { id: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([] as { id: string }[]),
    ]);

    const grants: Grant[] = assignments.map((a) => ({
      roleId: a.roleId,
      roleName: a.role.name,
      campusId: a.campusId,
      dataScope: a.role.dataScope,
      permissions: new Set(
        a.role.permissions
          .map((p) => p.permissionKey)
          .filter((k): k is PermissionKey => isPermissionKey(k)),
      ),
    }));

    return new AccessContext({
      userId: user.id,
      organizationId,
      isPlatformAdmin: user.isPlatformAdmin,
      grants,
      organizationCampusIds: campuses.map((c) => c.id),
    });
  }
}
