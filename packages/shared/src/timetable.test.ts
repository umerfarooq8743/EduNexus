import { describe, expect, it } from 'vitest';
import { lessonsPerDayCap, overlapCliques, timesOverlap, toMinutes } from './timetable.js';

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
