import { describe, expect, it } from 'vitest';
import { assessRisk, attendanceRate, mean, slope, stdDev, zScore, type RiskInput } from './analytics.js';

const base: RiskInput = {
  attendance: 95,
  attendanceRecent: 95,
  attendancePrevious: 96,
  latestPercent: 72,
  latestPassed: true,
  failedSubjects: [],
  sectionMean: 70,
  sectionStd: 10,
  history: [70, 72],
};

describe('analytics statistics', () => {
  it('computes mean, spread, z-score and slope', () => {
    expect(mean([60, 70, 80])).toBe(70);
    expect(stdDev([60, 70, 80])).toBeCloseTo(8.165, 3);
    expect(zScore(55, 70, 10)).toBe(-1.5);
    expect(zScore(55, 70, 0)).toBeNull();
    expect(slope([80, 70, 60])).toBe(-10);
    expect(slope([75])).toBeNull();
    expect(mean([])).toBeNull();
  });

  it('weights attendance statuses', () => {
    expect(attendanceRate({ PRESENT: 6, LATE: 1, HALF_DAY: 2, ABSENT: 1 })).toBe(80);
    expect(attendanceRate({})).toBeNull();
  });
});

describe('risk assessment', () => {
  it('leaves a steady student on track', () => {
    expect(assessRisk(base)).toMatchObject({ score: 0, level: 'LOW', factors: [] });
  });

  it('explains a high-risk student with every contributing factor', () => {
    const r = assessRisk({
      ...base,
      attendance: 68,
      attendanceRecent: 60,
      attendancePrevious: 78,
      latestPercent: 38,
      latestPassed: false,
      failedSubjects: ['Mathematics', 'Science'],
      history: [61, 50, 38],
      feeOverdueDays: 45,
    });
    expect(r.level).toBe('HIGH');
    expect(r.score).toBe(100);
    expect(r.factors.map((f) => f.key)).toEqual(['attendance', 'failed', 'below_section', 'attendance_drop', 'falling', 'fees']);
    expect(r.factors.find((f) => f.key === 'failed')!.detail).toBe('38% overall: Mathematics, Science');
    expect(r.factors.find((f) => f.key === 'below_section')!.detail).toBe('38% against a section average of 70%');
  });

  it('flags slipping attendance as needing attention, and ignores fees the viewer may not see', () => {
    const r = assessRisk({ ...base, attendance: 80, latestPercent: 61, feeOverdueDays: undefined }); // z = -0.9
    expect(r).toMatchObject({ level: 'LOW', score: 15 });
    expect(assessRisk({ ...base, attendance: 80, latestPercent: 58 }).level).toBe('MEDIUM'); // z = -1.2 → +10
  });

  it('reports when there is nothing to judge by', () => {
    expect(assessRisk({ ...base, attendance: null, attendanceRecent: null, attendancePrevious: null, latestPercent: null, latestPassed: null, history: [] }).insufficientData).toBe(true);
  });
});
