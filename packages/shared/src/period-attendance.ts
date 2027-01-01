// Phase B — Period-wise attendance: a register per lesson, kept beside the daily register.
// Daily attendance stays the source of every attendance report; period marks show who missed which lessons.

import { summarizeAttendance, type AttendanceCounts, type AttendanceStatus, type AttendanceSummary } from './students.js';

export interface PeriodDayInput {
  /** The day's lesson periods in timetable order. */
  periodIds: readonly string[];
  /** This student's period marks for the day. */
  marks: readonly { periodId: string; status: AttendanceStatus }[];
  /** This student's daily mark, if any. */
  daily: AttendanceStatus | null;
}

export interface PeriodDay {
  /** Period id → status, for the periods that were marked. */
  statuses: Record<string, AttendanceStatus>;
  /** Periods marked absent, in timetable order. */
  missed: string[];
  /** Periods marked late, in timetable order. */
  late: string[];
  /** Lesson periods with no mark for the student. */
  unmarked: string[];
  /** Marked present (or late) for the day but absent from at least one lesson — worth a follow-up. */
  missedWhilePresent: boolean;
  /** Over the marked periods, with the same rules as daily attendance. */
  summary: AttendanceSummary;
}

/** One student's day by period. Marks for periods that aren't in `periodIds` are counted, after the listed ones. */
export function periodDay({ periodIds, marks, daily }: PeriodDayInput): PeriodDay {
  const statuses: Record<string, AttendanceStatus> = {};
  for (const m of marks) statuses[m.periodId] = m.status;
  const order = [...periodIds, ...marks.map((m) => m.periodId).filter((id) => !periodIds.includes(id))];
  const counts: AttendanceCounts = {};
  for (const id of order) {
    const s = statuses[id];
    if (s) counts[s] = (counts[s] ?? 0) + 1;
  }
  const missed = order.filter((id) => statuses[id] === 'ABSENT');
  return {
    statuses,
    missed,
    late: order.filter((id) => statuses[id] === 'LATE'),
    unmarked: periodIds.filter((id) => !statuses[id]),
    missedWhilePresent: (daily === 'PRESENT' || daily === 'LATE') && missed.length > 0,
    summary: summarizeAttendance(counts),
  };
}
