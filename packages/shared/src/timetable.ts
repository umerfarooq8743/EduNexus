import type { PeriodKind, Weekday } from './enums.js';

export const TIMETABLE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type TimetableStatus = (typeof TIMETABLE_STATUSES)[number];
export const TIMETABLE_STATUS_LABELS: Record<TimetableStatus, string> = { DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived' };

/** "HH:mm" → minutes after midnight. */
export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Two "HH:mm" ranges overlap (touching ends don't). */
export function timesOverlap(a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }): boolean {
  return toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime);
}

export interface TimedSlot {
  id: string;
  weekday: Weekday;
  startTime: string;
  endTime: string;
}

/**
 * Groups of slots that are all running at the same moment, per weekday. For intervals the largest
 * such groups are found at the start times, so "at most one lesson per teacher in each group" is
 * exactly "a teacher never teaches two overlapping lessons", even across shifts with different bells.
 */
export function overlapCliques(slots: readonly TimedSlot[]): string[][] {
  const byDay = new Map<Weekday, TimedSlot[]>();
  for (const s of slots) byDay.set(s.weekday, [...(byDay.get(s.weekday) ?? []), s]);
  const seen = new Set<string>();
  const cliques: string[][] = [];
  for (const daySlots of byDay.values()) {
    for (const start of new Set(daySlots.map((s) => toMinutes(s.startTime)))) {
      const group = daySlots
        .filter((s) => toMinutes(s.startTime) <= start && start < toMinutes(s.endTime))
        .map((s) => s.id)
        .sort();
      const key = group.join('|');
      if (group.length && !seen.has(key)) {
        seen.add(key);
        cliques.push(group);
      }
    }
  }
  return cliques;
}

/** The fewest lessons per day that still fits a weekly demand. */
export const lessonsPerDayCap = (perWeek: number, days: number): number => (days > 0 ? Math.ceil(perWeek / days) : perWeek);

// ─── Teacher availability and double periods ────────────────────────────────

export const TEACHER_PERIOD_PREFERENCES = ['UNAVAILABLE', 'AVOID', 'PREFERRED'] as const;
export type TeacherPeriodPreference = (typeof TEACHER_PERIOD_PREFERENCES)[number];
export const TEACHER_PERIOD_PREFERENCE_LABELS: Record<TeacherPeriodPreference, string> = {
  UNAVAILABLE: 'Unavailable',
  AVOID: 'Avoid if possible',
  PREFERRED: 'Preferred',
};
export const TEACHER_PERIOD_PREFERENCE_HINTS: Record<TeacherPeriodPreference, string> = {
  UNAVAILABLE: 'Never scheduled then',
  AVOID: 'Used only when nothing else fits',
  PREFERRED: 'Lessons go here where possible',
};

/** Longest change-over between two lessons that still counts as back to back. */
export const BACK_TO_BACK_GAP_MINUTES = 10;

export interface DayPeriod {
  id: string;
  kind: PeriodKind;
  startTime: string;
  endTime: string;
}

/**
 * For each lesson period, the lesson period right after it when the two are back to back: next in the
 * day's order (`periods` sorted as the bell schedule runs), with no break or assembly between, starting at
 * most {@link BACK_TO_BACK_GAP_MINUTES} minutes after the first ends. Double periods use only such pairs.
 */
export function backToBackPeriods(periods: readonly DayPeriod[]): Map<string, string> {
  const next = new Map<string, string>();
  for (let i = 0; i + 1 < periods.length; i++) {
    const a = periods[i]!;
    const b = periods[i + 1]!;
    if (a.kind !== 'LESSON' || b.kind !== 'LESSON') continue;
    const gap = toMinutes(b.startTime) - toMinutes(a.endTime);
    if (gap >= 0 && gap <= BACK_TO_BACK_GAP_MINUTES) next.set(a.id, b.id);
  }
  return next;
}

/**
 * Slots that run at any moment of the marked times. A teacher marked unavailable in one shift's period is
 * also unavailable in an overlapping period of another shift, because the mark is about the time.
 */
export function overlappingSlotIds(marks: readonly TimedSlot[], slots: readonly TimedSlot[]): Set<string> {
  const out = new Set<string>();
  for (const m of marks) {
    for (const s of slots) if (s.weekday === m.weekday && timesOverlap(s, m)) out.add(s.id);
  }
  return out;
}

/** How many days have a back-to-back pair free for a double period, leaving out slots its teacher can't teach. */
export function daysWithDoubleRoom(slots: readonly (TimedSlot & { next: string | null })[], blocked: ReadonlySet<string> = new Set()): number {
  const ids = new Set(slots.map((s) => s.id));
  const days = new Set<Weekday>();
  for (const s of slots) {
    if (s.next && ids.has(s.next) && !blocked.has(s.id) && !blocked.has(s.next)) days.add(s.weekday);
  }
  return days.size;
}
