import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../database/prisma.service.js';

/** Active (not revoked, not expired) assignments of roles that require two-step sign-in. */
export function requiredTwoStepAssignments(now: Date = new Date()): Prisma.UserRoleWhereInput {
  return {
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    role: { requireTwoStep: true, deletedAt: null },
  };
}

/** Names of the user's current roles that require two-step sign-in (empty when none does). */
export async function rolesRequiringTwoStep(prisma: PrismaService, userId: string): Promise<string[]> {
  const rows = await prisma.userRole.findMany({
    where: { userId, ...requiredTwoStepAssignments() },
    select: { role: { select: { name: true } } },
  });
  return [...new Set(rows.map((r) => r.role.name))].sort();
}
