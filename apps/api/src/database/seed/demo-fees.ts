import type { PrismaClient } from '../../generated/prisma/client.js';

/** Demo fee heads (organization-wide). */
const HEADS = [
  { code: 'TUI', name: 'Tuition fee', defaultFrequency: 'MONTHLY', sortOrder: 1 },
  { code: 'LAB', name: 'Computer lab fee', defaultFrequency: 'MONTHLY', sortOrder: 2 },
  { code: 'ANN', name: 'Annual charges', defaultFrequency: 'ANNUAL', sortOrder: 3 },
  { code: 'ADM', name: 'Admission fee', defaultFrequency: 'ONE_TIME', sortOrder: 4 },
] as const;

/**
 * Fee heads plus one fee structure per class for the current academic year (all campuses).
 * Additive and idempotent: existing heads and structures are left untouched. No vouchers or
 * payments are seeded — they are generated in the app so every ledger entry is a real posting.
 */
export async function seedDemoFees(prisma: PrismaClient, organizationId: string): Promise<{ heads: number; structures: number }> {
  await prisma.feeHead.createMany({ data: HEADS.map((h) => ({ organizationId, ...h })), skipDuplicates: true });
  const heads = await prisma.feeHead.findMany({ where: { organizationId, code: { in: HEADS.map((h) => h.code) } }, select: { id: true, code: true } });
  const head = Object.fromEntries(heads.map((h) => [h.code, h.id])) as Record<(typeof HEADS)[number]['code'], string>;
  const year = await prisma.academicYear.findFirst({ where: { organizationId, isCurrent: true }, select: { id: true } });
  if (!year) return { heads: heads.length, structures: 0 };
  const creator = await prisma.user.findFirst({ where: { organizationId, email: { startsWith: 'finance.manager@' } }, select: { id: true } });
  if (!creator) return { heads: heads.length, structures: 0 };
  const classes = await prisma.schoolClass.findMany({ where: { organizationId, isActive: true }, select: { id: true, name: true, campusId: true, gradeLevel: true } });
  const existing = new Set((await prisma.feeStructure.findMany({ where: { academicYearId: year.id }, select: { classId: true } })).map((s) => s.classId));
  let created = 0;
  for (const c of classes) {
    if (existing.has(c.id)) continue;
    const grade = Math.max(c.gradeLevel, 0);
    await prisma.feeStructure.create({
      data: {
        organizationId,
        campusId: c.campusId,
        academicYearId: year.id,
        classId: c.id,
        name: `${c.name} fees`,
        dueDay: 10,
        lateFee: 500,
        createdById: creator.id,
        items: {
          create: [
            { feeHeadId: head.TUI, amount: 3500 + grade * 250, frequency: 'MONTHLY' },
            ...(grade >= 3 ? [{ feeHeadId: head.LAB, amount: 500, frequency: 'MONTHLY' as const }] : []),
            { feeHeadId: head.ANN, amount: 6000, frequency: 'ANNUAL' },
            { feeHeadId: head.ADM, amount: 10000, frequency: 'ONE_TIME' },
          ],
        },
      },
    });
    created++;
  }
  return { heads: heads.length, structures: created };
}
