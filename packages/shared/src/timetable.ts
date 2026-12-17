import type { Weekday } from './enums.js';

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
