import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * One example request type so the approvals screens have something to work with: teachers and
 * principals can raise a purchase request; the principal approves, and finance also signs off from
 * 50,000. No requests are seeded. Idempotent.
 */
export async function seedDemoWorkflows(prisma: PrismaClient, organizationId: string): Promise<{ created: boolean }> {
  const name = 'Purchase request';
  if (await prisma.workflowDefinition.findFirst({ where: { organizationId, name }, select: { id: true } })) return { created: false };
  const roles = await prisma.role.findMany({
    where: { organizationId, systemKey: { in: ['teacher', 'class_teacher', 'principal', 'finance_manager', 'organization_admin'] } },
    select: { id: true, systemKey: true },
  });
  const role = (key: string) => roles.find((r) => r.systemKey === key)?.id;
  const principal = role('principal');
  const finance = role('finance_manager');
  const admin = await prisma.userRole.findFirst({ where: { organizationId, roleId: role('organization_admin'), revokedAt: null }, select: { userId: true } });
  if (!principal || !finance || !admin) return { created: false };
  await prisma.workflowDefinition.create({
    data: {
      organizationId,
      name,
      description: 'Equipment, supplies or services to buy for a campus.',
      usesAmount: true,
      requesterRoleIds: [role('teacher'), role('class_teacher'), principal].filter((x): x is string => !!x),
      createdById: admin.userId,
      versions: {
        create: {
          version: 1,
          createdById: admin.userId,
          steps: [
            { name: 'Principal review', roleId: principal, minAmount: null },
            { name: 'Finance approval', roleId: finance, minAmount: 50000 },
          ],
        },
      },
    },
  });
  return { created: true };
}
