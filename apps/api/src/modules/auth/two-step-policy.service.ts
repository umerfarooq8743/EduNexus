import { BadRequestException, ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AuthenticatedUser } from '../access/access.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { requiredTwoStepAssignments } from './two-step-policy.js';

export interface TwoStepPolicy {
  /** MFA_ENCRYPTION_KEY is set, so two-step sign-in can be used and required. */
  available: boolean;
  roles: {
    id: string;
    name: string;
    systemKey: string | null;
    required: boolean;
    /** People holding the role now (active assignments). */
    holders: number;
    /** Of those, how many haven't turned two-step sign-in on yet. */
    holdersWithoutTwoStep: number;
  }[];
}

/** Which roles of an organization must use two-step sign-in (organization:configure). */
@Injectable()
export class TwoStepPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get(organizationId: string): Promise<TwoStepPolicy> {
    const [roles, counts] = await Promise.all([
      this.prisma.role.findMany({
        where: { organizationId, deletedAt: null },
        select: { id: true, name: true, systemKey: true, requireTwoStep: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.$queryRaw<{ role_id: string; holders: number; without: number }[]>`
        SELECT ur."role_id",
               count(DISTINCT ur."user_id")::int AS holders,
               count(DISTINCT ur."user_id") FILTER (WHERE u."mfa_enabled_at" IS NULL)::int AS without
        FROM "user_roles" ur
        JOIN "users" u ON u."id" = ur."user_id"
        WHERE ur."organization_id" = ${organizationId}::uuid
          AND ur."revoked_at" IS NULL
          AND (ur."expires_at" IS NULL OR ur."expires_at" > ${new Date()})
          AND u."deleted_at" IS NULL
          AND u."status" IN ('ACTIVE', 'INVITED')
        GROUP BY ur."role_id"`,
    ]);
    const byRole = new Map(counts.map((c) => [c.role_id, c]));
    return {
      available: !!this.env.MFA_ENCRYPTION_KEY,
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        systemKey: r.systemKey,
        required: r.requireTwoStep,
        holders: byRole.get(r.id)?.holders ?? 0,
        holdersWithoutTwoStep: byRole.get(r.id)?.without ?? 0,
      })),
    };
  }

  /** Replaces the list of roles that require two-step sign-in. Audited. */
  async set(organizationId: string, actor: AuthenticatedUser, roleIds: string[]): Promise<TwoStepPolicy> {
    if (roleIds.length && !this.env.MFA_ENCRYPTION_KEY) {
      throw new ServiceUnavailableException('Two-step sign-in is not set up on this server. Ask your administrator to set MFA_ENCRYPTION_KEY.');
    }
    const roles = await this.prisma.role.findMany({
      where: { organizationId, deletedAt: null },
      select: { id: true, name: true, requireTwoStep: true },
    });
    const known = new Set(roles.map((r) => r.id));
    if (roleIds.some((id) => !known.has(id))) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: [{ path: 'roleIds', message: 'Choose roles of your organization' }] });
    }
    const wanted = new Set(roleIds);

    // Don't lock the administrator out by surprise: the rule would apply to them at once.
    const own = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { mfaEnabledAt: true } });
    if (!own.mfaEnabledAt) {
      const mine = await this.prisma.userRole.findMany({
        where: { userId: actor.id, roleId: { in: roleIds }, ...requiredTwoStepAssignments(), role: { deletedAt: null } },
        select: { role: { select: { name: true } } },
      });
      if (mine.length) {
        throw new ConflictException(`Turn on two-step sign-in for your own account first: it would apply to you as ${[...new Set(mine.map((m) => m.role.name))].join(', ')}.`);
      }
    }

    const before = roles.filter((r) => r.requireTwoStep).map((r) => r.name).sort();
    const after = roles.filter((r) => wanted.has(r.id)).map((r) => r.name).sort();
    if (before.join('\n') !== after.join('\n')) {
      await this.prisma.$transaction(async (tx) => {
        await tx.role.updateMany({ where: { organizationId, deletedAt: null, id: { in: roleIds } }, data: { requireTwoStep: true } });
        await tx.role.updateMany({ where: { organizationId, requireTwoStep: true, id: { notIn: roleIds } }, data: { requireTwoStep: false } });
        await this.audit.record(
          {
            action: 'TWO_STEP_POLICY_CHANGED',
            module: 'organization',
            entityType: 'Organization',
            entityId: organizationId,
            organizationId,
            summary: after.length ? `Two-step sign-in required for: ${after.join(', ')}` : 'Two-step sign-in no longer required for any role',
            before: { requiredRoles: before },
            after: { requiredRoles: after },
          },
          tx,
        );
      });
    }
    return this.get(organizationId);
  }
}
