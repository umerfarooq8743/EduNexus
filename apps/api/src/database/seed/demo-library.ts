import type { PrismaClient } from '../../generated/prisma/client.js';

const BOOKS = [
  ['A Brief History of Time', 'Stephen Hawking', 'Science', 'S-01', 2],
  ['The Old Man and the Sea', 'Ernest Hemingway', 'Fiction', 'F-02', 3],
  ['Oxford Advanced Learner’s Dictionary', 'A. S. Hornby', 'Reference', 'R-01', 1],
  ['Concepts of Physics', 'H. C. Verma', 'Science', 'S-02', 4],
  ['Bang-e-Dra', 'Allama Iqbal', 'Poetry', 'P-01', 2],
] as const;

/** A small catalogue for the main demo campus (idempotent). */
export async function seedDemoLibrary(prisma: PrismaClient, organizationId: string): Promise<{ books: number }> {
  if (await prisma.libraryBook.count({ where: { organizationId } })) return { books: 0 };
  const campus = await prisma.campus.findFirst({ where: { organizationId, code: 'MAIN' }, select: { id: true } });
  if (!campus) return { books: 0 };
  let n = 0;
  await prisma.librarySettings.upsert({ where: { organizationId }, create: { organizationId, finePerDay: 10 }, update: {} });
  for (const [title, author, category, shelf, copies] of BOOKS) {
    await prisma.libraryBook.create({
      data: { organizationId, campusId: campus.id, title, author, category, shelf, copies: { create: Array.from({ length: copies }, () => ({ organizationId, accessionNumber: `DEMO-${String(++n).padStart(3, '0')}` })) } },
    });
  }
  return { books: BOOKS.length };
}
