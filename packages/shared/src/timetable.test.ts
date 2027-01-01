import { describe, expect, it } from 'vitest';
import { backToBackPeriods, daysWithDoubleRoom, lessonsPerDayCap, overlapCliques, overlappingSlotIds, timesOverlap, toMinutes } from './timetable.js';

describe('timetable helpers', () => {
  it('converts and compares times', () => {
    expect(toMinutes('08:40')).toBe(520);
    expect(timesOverlap({ startTime: '08:00', endTime: '08:40' }, { startTime: '08:40', endTime: '09:20' })).toBe(false);
    expect(timesOverlap({ startTime: '08:00', endTime: '08:40' }, { startTime: '08:30', endTime: '09:10' })).toBe(true);
  });

  it('finds the slots running at the same moment, across shifts', () => {
    const cliques = overlapCliques([
      { id: 'm1', weekday: 'MON', startTime: '08:00', endTime: '08:40' },
      { id: 'm2', weekday: 'MON', startTime: '08:40', endTime: '09:20' },
      { id: 'e1', weekday: 'MON', startTime: '08:30', endTime: '09:10' },
      { id: 't1', weekday: 'TUE', startTime: '08:00', endTime: '08:40' },
    ]);
    expect(cliques).toContainEqual(['e1', 'm1']);
    expect(cliques).toContainEqual(['e1', 'm2']);
    expect(cliques).toContainEqual(['t1']);
    expect(cliques.some((c) => c.includes('m1') && c.includes('m2'))).toBe(false);
  });

  it('caps lessons per day', () => {
    expect(lessonsPerDayCap(5, 5)).toBe(1);
    expect(lessonsPerDayCap(7, 5)).toBe(2);
    expect(lessonsPerDayCap(3, 6)).toBe(1);
  });
});

describe('teacher availability and double periods', () => {
  const day = [
    { id: 'p1', kind: 'LESSON' as const, startTime: '08:00', endTime: '08:40' },
    { id: 'p2', kind: 'LESSON' as const, startTime: '08:45', endTime: '09:25' },
    { id: 'brk', kind: 'BREAK' as const, startTime: '09:25', endTime: '09:45' },
    { id: 'p3', kind: 'LESSON' as const, startTime: '09:45', endTime: '10:25' },
    { id: 'p4', kind: 'LESSON' as const, startTime: '10:45', endTime: '11:25' },
    { id: 'p5', kind: 'LESSON' as const, startTime: '11:25', endTime: '12:05' },
  ];

  it('pairs only back-to-back lessons, never across a break or a long gap', () => {
    const next = backToBackPeriods(day);
    expect(Object.fromEntries(next)).toEqual({ p1: 'p2', p4: 'p5' });
  });

  it('marks a time, so overlapping periods of another shift are covered too', () => {
    const slots = [
      { id: 'm1', weekday: 'MON' as const, startTime: '08:00', endTime: '08:40' },
      { id: 'm2', weekday: 'MON' as const, startTime: '08:40', endTime: '09:20' },
      { id: 'e1', weekday: 'MON' as const, startTime: '08:30', endTime: '09:10' },
      { id: 't1', weekday: 'TUE' as const, startTime: '08:00', endTime: '08:40' },
    ];
    expect([...overlappingSlotIds([slots[0]!], slots)].sort()).toEqual(['e1', 'm1']);
    expect(overlappingSlotIds([], slots).size).toBe(0);
  });

  it('counts the days that still have room for a double period', () => {
    const slots = [
      { id: 'a1', weekday: 'MON' as const, startTime: '08:00', endTime: '08:40', next: 'a2' },
      { id: 'a2', weekday: 'MON' as const, startTime: '08:40', endTime: '09:20', next: null },
      { id: 'b1', weekday: 'TUE' as const, startTime: '08:00', endTime: '08:40', next: 'b2' },
      { id: 'b2', weekday: 'TUE' as const, startTime: '08:40', endTime: '09:20', next: null },
    ];
    expect(daysWithDoubleRoom(slots)).toBe(2);
    expect(daysWithDoubleRoom(slots, new Set(['b2']))).toBe(1);
    expect(daysWithDoubleRoom(slots, new Set(['a1', 'b1']))).toBe(0);
  });
});
