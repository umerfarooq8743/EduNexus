import { describe, expect, it } from 'vitest';
import { competitionRanks, computeStudentResult, computeTermResult, gradeFor, round2, weightsProblem, type GradeBandInput } from './assessment.js';

const BANDS: GradeBandInput[] = [
  { grade: 'A+', minPercent: 90, maxPercent: 100, gradePoint: 4, isPassing: true },
  { grade: 'A', minPercent: 80, maxPercent: 89.99, gradePoint: 3.7, isPassing: true },
  { grade: 'B', minPercent: 70, maxPercent: 79.99, gradePoint: 3, isPassing: true },
  { grade: 'C', minPercent: 60, maxPercent: 69.99, gradePoint: 2, isPassing: true },
  { grade: 'D', minPercent: 40, maxPercent: 59.99, gradePoint: 1, isPassing: true },
  { grade: 'F', minPercent: 0, maxPercent: 39.99, gradePoint: 0, isPassing: false },
];
const SCALE = { passingPercent: 40, bands: BANDS };

describe('round2', () => {
  it('rounds half away from zero without float drift', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(83.333333)).toBe(83.33);
    expect(round2(66.665)).toBe(66.67);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(0)).toBe(0);
  });
});

describe('gradeFor', () => {
  it('picks the band whose minimum is the highest at or below the percentage', () => {
    expect(gradeFor(100, BANDS)?.grade).toBe('A+');
    expect(gradeFor(90, BANDS)?.grade).toBe('A+');
    expect(gradeFor(89.99, BANDS)?.grade).toBe('A');
    expect(gradeFor(79.995, BANDS)?.grade).toBe('B'); // falls in the 79.99–80 gap: still graded
    expect(gradeFor(40, BANDS)?.grade).toBe('D');
    expect(gradeFor(39.99, BANDS)?.grade).toBe('F');
    expect(gradeFor(0, BANDS)?.grade).toBe('F');
  });
  it('returns null when no band starts low enough', () => {
    expect(gradeFor(10, BANDS.slice(0, 2))).toBeNull();
    expect(gradeFor(50, [])).toBeNull();
  });
  it('does not depend on band order', () => {
    expect(gradeFor(85, [...BANDS].reverse())?.grade).toBe('A');
  });
});

describe('competitionRanks', () => {
  it('shares ranks for ties and skips the following rank', () => {
    const ranks = competitionRanks([
      { key: 'a', score: 70 },
      { key: 'b', score: 95 },
      { key: 'c', score: 70 },
      { key: 'd', score: 50 },
      { key: 'e', score: 95 },
    ]);
    expect(Object.fromEntries(ranks)).toEqual({ b: 1, e: 1, a: 3, c: 3, d: 5 });
  });
  it('handles empty and single inputs', () => {
    expect(competitionRanks([]).size).toBe(0);
    expect(competitionRanks([{ key: 1, score: 0 }]).get(1)).toBe(1);
  });
});

describe('computeStudentResult', () => {
  const papers = [
    { paperId: 'eng', subjectName: 'English', subjectCode: 'ENG', maxMarks: 100, passMarks: 33 },
    { paperId: 'mth', subjectName: 'Mathematics', subjectCode: 'MTH', maxMarks: 50, passMarks: 17 },
  ];
  const marks = (eng: number | null, mth: number | null, absent: Partial<Record<'eng' | 'mth', boolean>> = {}) =>
    new Map([
      ['eng', { marksObtained: absent.eng ? null : eng, isAbsent: !!absent.eng }],
      ['mth', { marksObtained: absent.mth ? null : mth, isAbsent: !!absent.mth }],
    ]);

  it('totals marks exactly and grades the overall percentage', () => {
    const r = computeStudentResult(papers, marks(72.5, 40.25), SCALE);
    expect(r.totalObtained).toBe(112.75);
    expect(r.totalMax).toBe(150);
    expect(r.percentage).toBe(75.17);
    expect(r.grade).toBe('B');
    expect(r.gradePoint).toBe(3);
    expect(r.isPass).toBe(true);
    expect(r.missingPaperIds).toEqual([]);
    expect(r.subjects.map((s) => [s.subjectCode, s.percentage, s.grade, s.isPass])).toEqual([
      ['ENG', 72.5, 'B', true],
      ['MTH', 80.5, 'A', true],
    ]);
  });

  it('fails a student who fails any paper even with a passing total', () => {
    const r = computeStudentResult(papers, marks(95, 16), SCALE);
    expect(r.percentage).toBe(74);
    expect(r.subjects[1]!.isPass).toBe(false);
    expect(r.isPass).toBe(false);
  });

  it('passes exactly at the pass marks and the passing percentage', () => {
    const r = computeStudentResult(papers, marks(43, 17), { ...SCALE, passingPercent: 40 });
    expect(r.percentage).toBe(40);
    expect(r.isPass).toBe(true);
    expect(computeStudentResult(papers, marks(42.99, 17), SCALE).isPass).toBe(false);
  });

  it('counts absence as zero and a failed paper', () => {
    const r = computeStudentResult(papers, marks(80, null, { mth: true }), SCALE);
    expect(r.totalObtained).toBe(80);
    expect(r.subjects[1]).toMatchObject({ isAbsent: true, obtained: 0, isPass: false });
    expect(r.isPass).toBe(false);
  });

  it('reports papers without marks as missing and never passes them', () => {
    const r = computeStudentResult(papers, new Map([['eng', { marksObtained: 90, isAbsent: false }]]), SCALE);
    expect(r.missingPaperIds).toEqual(['mth']);
    expect(r.isPass).toBe(false);
  });

  it('fails when the overall percentage is below the scale pass mark', () => {
    expect(computeStudentResult(papers, marks(70, 40), { ...SCALE, passingPercent: 90 }).isPass).toBe(false);
  });

  it('does not pass a student with no papers', () => {
    const r = computeStudentResult([], new Map(), SCALE);
    expect(r).toMatchObject({ totalMax: 0, percentage: 0, isPass: false });
  });
});

describe('term results', () => {
  const scale = { passingPercent: 40, bands: [{ grade: 'A', minPercent: 80, maxPercent: 100, gradePoint: 4, isPassing: true }, { grade: 'C', minPercent: 40, maxPercent: 79.99, gradePoint: 2, isPassing: true }, { grade: 'F', minPercent: 0, maxPercent: 39.99, gradePoint: 0, isPassing: false }] };
  const paper = (subjectId: string, obtained: number, maxMarks: number, passMarks: number, isAbsent = false) => ({ subjectId, subjectName: subjectId, subjectCode: subjectId, obtained, maxMarks, passMarks, isAbsent });
  const exam = (name: string, weight: number, papers: ReturnType<typeof paper>[] | null) => ({
    examId: name,
    name,
    weight,
    result: papers && { totalObtained: papers.reduce((t, x) => t + x.obtained, 0), totalMax: papers.reduce((t, x) => t + x.maxMarks, 0), subjects: papers },
  });

  it('weights must add up to exactly 100', () => {
    expect(weightsProblem([33.33, 33.33, 33.34])).toBeNull();
    expect(weightsProblem([30, 60])).toMatch(/90%/);
  });

  it('combines exams and subjects by weight, whatever their maximum marks', () => {
    const r = computeTermResult([exam('mid', 30, [paper('m', 40, 50, 20), paper('e', 80, 100, 33)]), exam('final', 70, [paper('m', 90, 100, 40), paper('e', 70, 100, 33), paper('s', 50, 100, 40)])], scale);
    expect(r).toMatchObject({ percentage: 73, grade: 'C', gradePoint: 2, isPass: true, isComplete: true });
    expect(r.exams.map((e) => e.percentage)).toEqual([80, 70]);
    expect(r.subjects.map((x) => [x.subjectId, x.percentage])).toEqual([['e', 73], ['m', 87], ['s', 50]]);
    expect(r.subjects[2]!.exams[0]).toBeNull(); // only in the final, so it counts fully
  });

  it('an absence counts as zero; a weak subject fails the student even with a good overall', () => {
    const absent = computeTermResult([exam('mid', 30, [paper('m', 0, 50, 20, true)]), exam('final', 70, [paper('m', 60, 100, 40)])], scale);
    expect(absent).toMatchObject({ percentage: 42, isPass: true });
    const weak = computeTermResult([exam('mid', 30, [paper('m', 10, 50, 20), paper('e', 100, 100, 40)]), exam('final', 70, [paper('m', 30, 100, 40), paper('e', 100, 100, 40)])], scale);
    expect(weak.percentage).toBeGreaterThan(40);
    expect(weak.isPass).toBe(false);
  });

  it('scales the remaining weights when a student missed a whole exam, and marks the result incomplete', () => {
    expect(computeTermResult([exam('mid', 30, null), exam('final', 70, [paper('m', 90, 100, 40)])], scale)).toMatchObject({ percentage: 90, isComplete: false, exams: [{ percentage: null }, { percentage: 90 }] });
  });
});
