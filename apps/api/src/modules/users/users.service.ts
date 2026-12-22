import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { describePermission, isPermissionKey, type PermissionKey } from '@school/shared';
import type {
  InviteUserInput,
  RoleAssignmentInput,
  UpdateUserInput,
  UserListQuery,
} from '@school/validation';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { orderByFor, pageArgs, paginated, searchWhere } from '../../common/pagination.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { canManageUser, missingPermissionsForGrant } from '../access/grant-policy.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthService, INVITATION_TTL_MS } from '../auth/auth.service.js';
import { MailService } from '../auth/mail.service.js';
import { MfaService } from '../auth/mfa.service.js';
import { SessionService } from '../auth/session.service.js';

const activeAssignment = () => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

const USER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  avatarUrl: true,
  status: true,
  organizationId: true,
  isPlatformAdmin: true,
  defaultCampusId: true,
  lastLoginAt: true,
  lockedUntil: true,
  mfaEnabledAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const ASSIGNMENT_SELECT = {
  id: true,
  roleId: true,
  campusId: true,
  expiresAt: true,
  createdAt: true,
  role: { select: { name: true, isSystem: true } },
  campus: { select: { name: true, code: true } },
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Users visible in scope: org-wide sees all; campus admins see users assigned to their campuses. */
  private visibleWhere(scope: DataScope) {
    const base = { organizationId: scope.organizationId, deletedAt: null };
    if (scope.organizationWide) return base;
    return {
      ...base,
      roles: { some: { ...activeAssignment(), campusId: { in: [...scope.campusIds] } } },
    };
  }

  async list(scope: DataScope, q: UserListQuery) {
    const where = {
      ...this.visibleWhere(scope),
      ...searchWhere(q.search, ['firstName', 'lastName', 'email']),
      ...(q.status ? { status: q.status } : {}),
      ...(q.roleId || q.campusId
        ? {
            AND: [
              {
                roles: {
                  some: {
                    ...activeAssignment(),
                    ...(q.roleId ? { roleId: q.roleId } : {}),
                    ...(q.campusId ? { campusId: q.campusId } : {}),
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: { ...USER_SELECT, roles: { where: activeAssignment(), select: ASSIGNMENT_SELECT } },
        orderBy: orderByFor(
          q,
          ['firstName', 'lastName', 'email', 'status', 'lastLoginAt', 'createdAt'],
          [{ firstName: 'asc' }, { lastName: 'asc' }],
        ),
        ...pageArgs(q),
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(items, total, q);
  }

  async get(scope: DataScope, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { AND: [{ id }, this.visibleWhere(scope)] },
      select: { ...USER_SELECT, roles: { where: activeAssignment(), select: ASSIGNMENT_SELECT } },
    });
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  private assertCanManage(
    access: AccessContext,
    permission: PermissionKey,
    user: Awaited<ReturnType<UsersService['get']>>,
  ) {
    if (user.id === access.userId) {
      throw new ForbiddenException('You cannot perform this action on your own account.');
    }
    if (
      !canManageUser(access, permission, {
        isPlatformAdmin: user.isPlatformAdmin,
        organizationId: user.organizationId,
        assignments: user.roles,
      })
    ) {
      throw new ForbiddenException('This user has access beyond your scope.');
    }
  }

  /** Validate role assignments: roles/campuses belong to the org and no privilege escalation. */
  private async validateAssignments(
    tx: Tx,
    access: AccessContext,
    organizationId: string,
    assignments: RoleAssignmentInput[],
  ) {
    const roleIds = [...new Set(assignments.map((a) => a.roleId))];
    const campusIds = [
      ...new Set(assignments.map((a) => a.campusId).filter((c): c is string => c !== null)),
    ];
    // Sequential: queries on one transaction connection must not run concurrently.
    const roles = await tx.role.findMany({
      where: { id: { in: roleIds }, organizationId, deletedAt: null },
      select: { id: true, name: true, permissions: { select: { permissionKey: true } } },
    });
    const campuses = await tx.campus.findMany({
      where: { id: { in: campusIds }, organizationId },
      select: { id: true },
    });
    if (roles.length !== roleIds.length)
      throw new BadRequestException('One or more roles do not exist.');
    if (campuses.length !== campusIds.length)
      throw new BadRequestException('One or more campuses do not exist.');

    const seen = new Set<string>();
    for (const a of assignments) {
      const key = `${a.roleId}:${a.campusId ?? 'org'}`;
      if (seen.has(key))
        throw new BadRequestException('The same role is assigned twice for the same scope.');
      seen.add(key);
      if (a.expiresAt && new Date(a.expiresAt).getTime() <= Date.now()) {
        throw new BadRequestException('Role expiry must be in the future.');
      }
      const role = roles.find((r) => r.id === a.roleId)!;
      const permissions = role.permissions.map((p) => p.permissionKey).filter(isPermissionKey);
      const missing = missingPermissionsForGrant(access, permissions, a.campusId);
      if (missing.length) {
        throw new ForbiddenException(
          `You cannot assign "${role.name}" ${a.campusId ? 'at this campus' : 'organization-wide'}: it includes permissions you do not hold (${missing.slice(0, 3).map(describePermission).join(', ')}${missing.length > 3 ? '…' : ''}).`,
        );
      }
    }
    return roles;
  }

  async invite(scope: DataScope, access: AccessContext, input: InviteUserInput) {
    const exists = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (exists) throw new ConflictException('A user with this email address already exists.');

    const user = await this.prisma.$transaction(async (tx) => {
      await this.validateAssignments(tx, access, scope.organizationId, input.roleAssignments);
      if (input.defaultCampusId) {
        const ok = await tx.campus.count({
          where: { id: input.defaultCampusId, organizationId: scope.organizationId },
        });
        if (!ok) throw new BadRequestException('Default campus does not exist.');
      }
      const created = await tx.user.create({
        data: {
          organizationId: scope.organizationId,
          email: input.email,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          defaultCampusId: input.defaultCampusId,
          status: 'INVITED',
        },
        select: { id: true, email: true, firstName: true, lastName: true, status: true },
      });
      await tx.userRole.createMany({
        data: input.roleAssignments.map((a) => ({
          userId: created.id,
          roleId: a.roleId,
          organizationId: scope.organizationId,
          campusId: a.campusId,
          expiresAt: a.expiresAt ? new Date(a.expiresAt) : null,
          grantedById: access.userId,
        })),
      });
      await this.audit.record(
        {
          action: 'INVITE',
          module: 'users',
          entityType: 'User',
          entityId: created.id,
          summary: `Invited ${created.firstName} ${created.lastName}`,
          after: { ...created, roleAssignments: input.roleAssignments },
        },
        tx,
      );
      return created;
    });

    await this.sendInvitation(user.id, user.email, user.firstName, access.userId);
    return this.get(scope, user.id);
  }

  private async sendInvitation(
    userId: string,
    email: string,
    firstName: string,
    invitedById: string,
  ) {
    const token = await this.auth.issueToken(userId, 'INVITATION', INVITATION_TTL_MS, invitedById);
    await this.mail.send({
      to: email,
      subject: 'You have been invited to EduNexus',
      text: `Hello ${firstName},\n\nAn account has been created for you. Set your password using the link below (valid for 7 days):\n\n${this.env.APP_URL}/accept-invitation?token=${token}\n`,
    });
  }

  async resendInvitation(scope: DataScope, access: AccessContext, id: string) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:create', user);
    if (user.status !== 'INVITED')
      throw new BadRequestException('This user has already accepted the invitation.');
    await this.sendInvitation(user.id, user.email, user.firstName, access.userId);
    await this.audit.record({
      action: 'INVITE',
      module: 'users',
      entityType: 'User',
      entityId: id,
      summary: 'Resent invitation',
    });
  }

  async update(scope: DataScope, access: AccessContext, id: string, input: UpdateUserInput) {
    const before = await this.get(scope, id);
    if (id !== access.userId) this.assertCanManage(access, 'users:edit', before);
    return this.prisma.$transaction(async (tx) => {
      if (input.defaultCampusId) {
        const ok = await tx.campus.count({
          where: { id: input.defaultCampusId, organizationId: scope.organizationId },
        });
        if (!ok) throw new BadRequestException('Default campus does not exist.');
      }
      const after = await tx.user.update({ where: { id }, data: input, select: USER_SELECT });
      await this.audit.record(
        {
          action: 'UPDATE',
          module: 'users',
          entityType: 'User',
          entityId: id,
          summary: `Updated ${after.firstName} ${after.lastName}`,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async setStatus(
    scope: DataScope,
    access: AccessContext,
    id: string,
    action: 'suspend' | 'reactivate',
  ) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:manage', user);
    if (action === 'suspend' && user.status !== 'ACTIVE' && user.status !== 'INVITED') {
      throw new BadRequestException('Only active or invited users can be suspended.');
    }
    if (action === 'reactivate' && user.status !== 'SUSPENDED') {
      throw new BadRequestException('Only suspended users can be reactivated.');
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.user.update({
        where: { id },
        data:
          action === 'suspend'
            ? { status: 'SUSPENDED' }
            : { status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null },
        select: USER_SELECT,
      });
      if (action === 'suspend') {
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'SUSPENDED' },
        });
      }
      await this.audit.record(
        {
          action: action === 'suspend' ? 'SUSPEND' : 'REACTIVATE',
          module: 'users',
          entityType: 'User',
          entityId: id,
          summary: `${action === 'suspend' ? 'Suspended' : 'Reactivated'} ${user.firstName} ${user.lastName}`,
          before: { status: user.status },
          after: { status: after.status },
        },
        tx,
      );
      return after;
    });
  }

  /** Replace the user's active role assignments; removed ones are revoked (history kept). */
  async setRoles(
    scope: DataScope,
    access: AccessContext,
    id: string,
    assignments: RoleAssignmentInput[],
  ) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:manage', user);

    await this.prisma.$transaction(async (tx) => {
      await this.validateAssignments(tx, access, scope.organizationId, assignments);
      const key = (a: { roleId: string; campusId: string | null }) =>
        `${a.roleId}:${a.campusId ?? 'org'}`;
      const desired = new Map(assignments.map((a) => [key(a), a]));
      const current = new Map(user.roles.map((r) => [key(r), r]));

      // Revoking also requires that the actor could have granted it (no stripping higher admins).
      for (const [k, existing] of current) {
        const wanted = desired.get(k);
        const sameExpiry =
          wanted !== undefined &&
          (wanted.expiresAt ? new Date(wanted.expiresAt).getTime() : null) ===
            (existing.expiresAt ? existing.expiresAt.getTime() : null);
        if (sameExpiry) continue;
        const role = await tx.role.findUniqueOrThrow({
          where: { id: existing.roleId },
          select: { permissions: { select: { permissionKey: true } } },
        });
        const missing = missingPermissionsForGrant(
          access,
          role.permissions.map((p) => p.permissionKey).filter(isPermissionKey),
          existing.campusId,
        );
        if (missing.length)
          throw new ForbiddenException(`You cannot remove "${existing.role.name}" from this user.`);
        await tx.userRole.update({
          where: { id: existing.id },
          data: { revokedAt: new Date(), revokedById: access.userId },
        });
        await this.audit.record(
          {
            action: 'ROLE_REVOKED',
            module: 'users',
            entityType: 'UserRole',
            entityId: existing.id,
            summary: `Revoked ${existing.role.name}${existing.campus ? ` at ${existing.campus.name}` : ' (all campuses)'}`,
            before: existing,
          },
          tx,
        );
        current.delete(k);
      }
      for (const [k, a] of desired) {
        if (current.has(k)) continue;
        const created = await tx.userRole.create({
          data: {
            userId: id,
            roleId: a.roleId,
            organizationId: scope.organizationId,
            campusId: a.campusId,
            expiresAt: a.expiresAt ? new Date(a.expiresAt) : null,
            grantedById: access.userId,
          },
          select: ASSIGNMENT_SELECT,
        });
        await this.audit.record(
          {
            action: 'ROLE_ASSIGNED',
            module: 'users',
            entityType: 'UserRole',
            entityId: created.id,
            summary: `Assigned ${created.role.name}${created.campus ? ` at ${created.campus.name}` : ' (all campuses)'}`,
            after: created,
          },
          tx,
        );
      }
    });
    return this.get(scope, id);
  }

  async roleHistory(scope: DataScope, id: string) {
    await this.get(scope, id);
    return this.prisma.userRole.findMany({
      where: { userId: id },
      select: {
        ...ASSIGNMENT_SELECT,
        revokedAt: true,
        grantedBy: { select: { firstName: true, lastName: true } },
        revokedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async loginHistory(scope: DataScope, id: string) {
    await this.get(scope, id);
    return this.auth.loginHistory(id);
  }

  async revokeSessions(scope: DataScope, access: AccessContext, id: string) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:manage', user);
    const count = await this.sessions.revokeAllForUser(id, 'ADMIN_REVOKED');
    await this.audit.record({
      action: 'SESSION_REVOKED',
      module: 'users',
      entityType: 'User',
      entityId: id,
      summary: `Signed ${user.firstName} out of ${count} session(s)`,
    });
    return { revoked: count };
  }

  /** For someone who lost their phone and recovery codes. They can sign in with their password alone afterwards. */
  async resetMfa(scope: DataScope, access: AccessContext, id: string) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:manage', user);
    if (!user.mfaEnabledAt) throw new BadRequestException('This user does not use two-step sign-in.');
    await this.prisma.$transaction(async (tx) => {
      await this.mfa.clear(tx, id);
      await this.audit.record({ action: 'MFA_DISABLED', module: 'users', entityType: 'User', entityId: id, summary: `Reset two-step sign-in for ${user.firstName} ${user.lastName}` }, tx);
    });
    await this.sessions.revokeAllForUser(id, 'MFA_RESET');
  }

  /** Soft delete: keeps history and foreign keys intact. */
  async remove(scope: DataScope, access: AccessContext, id: string) {
    const user = await this.get(scope, id);
    this.assertCanManage(access, 'users:delete', user);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          status: 'DEACTIVATED',
          email: `deleted+${id}@invalid.local`,
        },
      });
      await tx.userRole.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: access.userId },
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'DELETED' },
      });
      await this.audit.record(
        {
          action: 'DELETE',
          module: 'users',
          entityType: 'User',
          entityId: id,
          summary: `Deleted ${user.firstName} ${user.lastName}`,
          before: user,
        },
        tx,
      );
    });
  }
}
