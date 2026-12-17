import { NotFoundException } from '@nestjs/common';
import type { DateRange, Weekday } from '@school/shared';
import { overlap, workingDates } from '@school/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { fromDateOnly, toDateOnly } from '../../common/dates.js';
import type { DataScope } from '../access/access-context.js';
import { fullCampusIds } from '../access/record-scope.js';

type Db = Prisma.TransactionClient;

/**
 * HR data is campus-level: only roles with full campus scope for the permission see it
 * (teachers' section-limited scopes never do; they use the self-service endpoints instead).
 */
export function hrCampuses(scope: DataScope, campusId?: string | null): string[] {
  const ids = fullCampusIds(scope);
  if (!campusId) return ids;
  return ids.includes(campusId) ? [campusId] : [];
}

export function assertHrCampus(scope: DataScope, campusId: string): void {
  if (!fullCampusIds(scope).includes(campusId)) throw new NotFoundException('Not found.');
}

export const EMPLOYEE_BRIEF = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  campusId: true,
  status: true,
  designation: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
} as const satisfies Prisma.EmployeeSelect;

export interface Calendar {
  workingDays: Weekday[];
  holidays: DateRange[];
}

/** The organization's working weekdays and the campus holidays overlapping `range`. */
export async function loadCalendar(db: Db, organizationId: string, campusId: string, range: DateRange): Promise<Calendar> {
  const [settings, holidays] = await Promise.all([
    db.schoolSettings.findUnique({ where: { organizationId }, select: { workingDays: true } }),
    db.holiday.findMany({
      where: {
        organizationId,
        isActive: true,
        startDate: { lte: toDateOnly(range.endDate) },
        endDate: { gte: toDateOnly(range.startDate) },
        OR: [{ campusId: null }, { campusId }],
      },
      select: { startDate: true, endDate: true },
    }),
  ]);
  return {
    workingDays: (settings?.workingDays ?? ['MON', 'TUE', 'WED', 'THU', 'FRI']),
    holidays: holidays.map((h) => ({ startDate: fromDateOnly(h.startDate), endDate: fromDateOnly(h.endDate) })),
  };
}

/** Working dates of `range` on the calendar. */
export const workingDatesIn = (range: DateRange, cal: Calendar): string[] => workingDates(range, cal.workingDays, cal.holidays);

/** Dates an employee was employed within `range` (join date to leaving date). */
export function employedRange(e: { joinDate: Date; leftOn: Date | null }, range: DateRange): DateRange | null {
  return overlap({ startDate: fromDateOnly(e.joinDate), endDate: e.leftOn ? fromDateOnly(e.leftOn) : '9999-12-31' }, range);
}
