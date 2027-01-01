'use client';

import { TIMETABLE_STATUS_LABELS, WEEKDAY_LABELS, type PeriodKind, type TimetableStatus, type Weekday } from '@school/shared';
import { Badge } from '@school/ui/display';
import { cn } from '@school/ui/lib/utils';

export interface TimetablePeriod {
  id: string;
  name: string;
  kind: PeriodKind;
  startTime: string;
  endTime: string;
}
export interface TimetableShift {
  id: string;
  name: string;
  workingDays: Weekday[];
  periods: TimetablePeriod[];
}
export interface TimetableLesson {
  id: string;
  sectionId: string;
  subjectId: string;
  teacherId: string | null;
  roomId: string | null;
  periodId: string;
  weekday: Weekday;
  subject: { id: string; name: string; code: string; color: string | null };
  teacher: { id: string; firstName: string; lastName: string } | null;
  room: { id: string; name: string; code: string; isLab: boolean } | null;
  sectionName?: string;
}
interface Person {
  id: string;
  firstName: string;
  lastName: string;
}
export interface TimetableRow {
  id: string;
  campusId: string;
  number: string;
  name: string;
  status: TimetableStatus;
  solverStatus: string;
  solveMs: number;
  lessonCount: number;
  warnings: string[];
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  campus: { id: string; name: string };
  academicYear: { id: string; name: string };
  createdBy: Person;
  publishedBy: Person | null;
}
export interface TimetableDetail extends TimetableRow {
  entries: TimetableLesson[];
  sections: { id: string; name: string; shiftId: string | null }[];
  teachers: { id: string; name: string }[];
  shifts: TimetableShift[];
  canEdit: boolean;
  canPublish: boolean;
  canDelete: boolean;
}
export interface TimetableCheck {
  sections: number;
  courses: number;
  lessons: number;
  teachers: number;
  lessonSlots: number;
  labRooms: number;
  /** Teachers with availability rules or period limits that apply to this campus. */
  teachersWithRules: number;
  /** Double periods the generator must place (two lessons in a row). */
  doublePeriods: number;
  issues: { level: 'error' | 'warning'; message: string }[];
  canGenerate: boolean;
}

const STATUS_VARIANT: Record<TimetableStatus, 'warning' | 'success' | 'muted'> = { DRAFT: 'warning', PUBLISHED: 'success', ARCHIVED: 'muted' };
export function TimetableStatusBadge({ status }: { status: TimetableStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{TIMETABLE_STATUS_LABELS[status]}</Badge>;
}

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

/**
 * Weekly grid: weekdays across, the shift's periods down. Lessons are matched by period id, so
 * several shifts can be shown one after another.
 */
export function TimetableGrid({
  shifts,
  lessons,
  show,
  onLessonClick,
}: {
  shifts: TimetableShift[];
  lessons: TimetableLesson[];
  /** What the second line of a lesson shows. */
  show: 'teacher' | 'section';
  onLessonClick?: (lesson: TimetableLesson) => void;
}) {
  const used = shifts.filter((s) => s.periods.some((p) => lessons.some((l) => l.periodId === p.id)));
  if (used.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">No lessons to show.</p>;
  return (
    <div className="space-y-6">
      {used.map((shift) => (
        <div key={shift.id} className="overflow-x-auto rounded-lg border">
          {used.length > 1 && <p className="border-b bg-muted/40 px-3 py-2 text-sm font-medium">{shift.name}</p>}
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead>
              <tr className="bg-muted/40">
                <th className="w-28 border-b px-3 py-2 text-left font-medium">Period</th>
                {shift.workingDays.map((d) => (
                  <th key={d} className="border-b px-2 py-2 text-left font-medium">
                    {WEEKDAY_LABELS[d]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shift.periods.map((p) =>
                p.kind !== 'LESSON' ? (
                  <tr key={p.id} className="bg-muted/20 text-xs text-muted-foreground">
                    <td className="border-b px-3 py-1">{p.name}</td>
                    <td className="border-b px-2 py-1" colSpan={shift.workingDays.length}>
                      {p.startTime}–{p.endTime}
                    </td>
                  </tr>
                ) : (
                  <tr key={p.id}>
                    <td className="border-b px-3 py-2 align-top">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.startTime}–{p.endTime}
                      </p>
                    </td>
                    {shift.workingDays.map((d) => {
                      const here = lessons.filter((l) => l.periodId === p.id && l.weekday === d);
                      return (
                        <td key={d} className="border-b p-1 align-top">
                          {here.map((l) => {
                            const second = show === 'teacher' ? (l.teacher ? personName(l.teacher) : 'No teacher yet') : (l.sectionName ?? '');
                            const body = (
                              <>
                                <span className="block truncate font-medium">{l.subject.name}</span>
                                <span className={cn('block truncate text-xs', !l.teacher && show === 'teacher' ? 'text-amber-600' : 'text-muted-foreground')}>{second}</span>
                                {l.room && <span className="block truncate text-xs text-muted-foreground">{l.room.name}</span>}
                              </>
                            );
                            const style = { borderLeftColor: l.subject.color ?? 'var(--primary)' };
                            return onLessonClick ? (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => onLessonClick(l)}
                                aria-label={`${l.subject.name}, ${WEEKDAY_LABELS[d]} ${p.name}`}
                                className="mb-1 block w-full rounded-md border border-l-4 bg-card px-2 py-1 text-left hover:bg-accent"
                                style={style}
                              >
                                {body}
                              </button>
                            ) : (
                              <div key={l.id} className="mb-1 rounded-md border border-l-4 bg-card px-2 py-1" style={style}>
                                {body}
                              </div>
                            );
                          })}
                        </td>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
