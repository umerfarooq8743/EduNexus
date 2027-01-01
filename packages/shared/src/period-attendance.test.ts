import { describe, expect, it } from 'vitest';
import { periodDay } from './period-attendance.js';

describe('period attendance day', () => {
  const periodIds = ['p1', 'p2', 'p3', 'p4'];

  it('lists missed, late and unmarked periods in timetable order', () => {
    const day = periodDay({ periodIds, daily: 'PRESENT', marks: [{ periodId: 'p3', status: 'ABSENT' }, { periodId: 'p1', status: 'PRESENT' }, { periodId: 'p2', status: 'LATE' }] });
    expect(day.missed).toEqual(['p3']);
    expect(day.late).toEqual(['p2']);
    expect(day.unmarked).toEqual(['p4']);
    expect(day.statuses).toEqual({ p1: 'PRESENT', p2: 'LATE', p3: 'ABSENT' });
    expect(day.missedWhilePresent).toBe(true);
    expect(day.summary).toMatchObject({ total: 3, attended: 2, percentage: 66.67 });
  });

  it('flags a missed lesson only when the student was present for the day', () => {
    const marks = [{ periodId: 'p1', status: 'ABSENT' as const }];
    expect(periodDay({ periodIds, daily: 'HALF_DAY', marks }).missedWhilePresent).toBe(false);
    expect(periodDay({ periodIds, daily: 'ABSENT', marks }).missedWhilePresent).toBe(false);
    expect(periodDay({ periodIds, daily: null, marks }).missedWhilePresent).toBe(false);
    expect(periodDay({ periodIds, daily: 'LATE', marks }).missedWhilePresent).toBe(true);
  });

  it('keeps marks of periods no longer in the day, after the listed ones', () => {
    const day = periodDay({ periodIds: ['p1'], daily: null, marks: [{ periodId: 'old', status: 'ABSENT' }, { periodId: 'p1', status: 'ABSENT' }] });
    expect(day.missed).toEqual(['p1', 'old']);
    expect(day.unmarked).toEqual([]);
    expect(periodDay({ periodIds, daily: null, marks: [] }).summary.percentage).toBeNull();
  });
});
