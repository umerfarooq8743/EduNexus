import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * Timetable inputs for the demo campuses. Grades 9–10 have physics, chemistry, biology and computer
 * science in labs (84 lab lessons a week at the Main campus), more than two labs can hold, so campuses
 * teaching those grades get a third laboratory. Idempotent.
 */
export async function seedDemoTimetable(prisma: PrismaClient, organizationId: string): Promise<{ labsAdded: number }> {
  const campuses = await prisma.campus.findMany({
    where: { organizationId, code: { in: ['MAIN', 'NORTH', 'RIVER'] }, classes: { some: { gradeLevel: { gte: 9 } } } },
    select: { id: true },
  });
  const category = await prisma.lookup.findFirst({ where: { organizationId, type: 'ROOM_CATEGORY', code: 'SCIENCE_LAB' }, select: { id: true } });
  let labsAdded = 0;
  for (const c of campuses) {
    const exists = await prisma.room.findFirst({ where: { campusId: c.id, code: 'LAB-PC' }, select: { id: true } });
    if (exists) continue;
    await prisma.room.create({
      data: { organizationId, campusId: c.id, code: 'LAB-PC', name: 'Physics & Chemistry Laboratory', categoryId: category?.id ?? null, capacity: 30, isLab: true, building: 'Science Block' },
    });
    labsAdded++;
  }
  return { labsAdded };
}
