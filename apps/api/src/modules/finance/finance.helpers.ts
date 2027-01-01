import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { todayIn } from '../../common/dates.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { DataScope } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';

/**
 * Finance data is campus-level: only roles with full campus scope see it (teachers and students,
 * whose scopes are limited to sections or their own records, never do).
 */
export function financeCampuses(scope: DataScope, campusId?: string | null): string[] {
  const ids = fullCampusIds(scope);
  if (!campusId) return ids;
  return ids.includes(campusId) ? [campusId] : [];
}

export function assertCampus(scope: DataScope, campusId: string): void {
  if (!fullCampusIds(scope).includes(campusId)) throw new NotFoundException('Not found.');
}

export async function orgToday(prisma: Pick<PrismaService, 'organization'>, organizationId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  return todayIn(org?.timezone);
}

export const STUDENT_BRIEF = { id: true, admissionNumber: true, firstName: true, lastName: true } as const satisfies Prisma.StudentSelect;

export const yearOf = (date: string): number => Number(date.slice(0, 4));
