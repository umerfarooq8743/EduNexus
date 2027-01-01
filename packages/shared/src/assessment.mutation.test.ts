import { describe, expect, it } from 'vitest';
import { computeStudentResult, computeTermResult, EXAM_TRANSITIONS, gradeFor, type TermExamInput } from './assessment.js';

// Cases added after mutation testing (Stryker) showed these grade rules could change without a failing test.

const bands = [
  { grade: 'A', minPercent: 80, gradePoint: 4 },
  { grade: 'B', minPercent: 60, gradePoint: 3 },
  { grade: 'C', minPercent: 40, gradePoint: 2 },
];
const scale = { passingPercent: 40, bands };
const paper = (paperId: string, maxMarks = 100, passMarks = 40) => ({ paperId, subjectName: paperId, subjectCode: paperId, maxMarks, passMarks });

describe('grades', () => {
  it('picks the highest band reached, whatever the order of the bands', () => {
    expect(gradeFor(85, [bands[2]!, bands[0]!, bands[1]!])?.grade).toBe('A');
    // Two bands with the same minimum: the first one wins.
    expect(gradeFor(70, [{ grade: 'B1', minPercent: 60 }, { grade: 'B2', minPercent: 60 }])?.grade).toBe('B1');
    expect(gradeFor(39.99, bands)).toBeNull();
  });
});

describe('exam result', () => {
  it('fails a paper and the exam when the mark is missing, and has no grade without a band', () => {
    const r = computeStudentResult([paper('m'), paper('e')], new Map([['m', { marksObtained: 90, isAbsent: false }]]), scale);
    expect(r.missingPaperIds).toEqual(['e']);
    expect(r.subjects.map((s) => [s.isAbsent, s.isPass])).toEqual([[false, true], [false, false]]);
    expect(r.isPass).toBe(false);
    const low = computeStudentResult([paper('m')], new Map([['m', { marksObtained: 10, isAbsent: false }]]), scale);
    expect(low).toMatchObject({ grade: null, gradePoint: null, isPass: false });
    expect(low.subjects[0]!.grade).toBeNull();
  });

  it('passes exactly at the pass marks and the passing percentage', () => {
    const r = computeStudentResult([paper('m')], new Map([['m', { marksObtained: 40, isAbsent: false }]]), scale);
    expect(r).toMatchObject({ percentage: 40, grade: 'C', gradePoint: 2, isPass: true });
  });

  it('gives a zero-mark paper 0% and fails an exam without papers', () => {
    const r = computeStudentResult([paper('practical', 0, 0)], new Map([['practical', { marksObtained: 0, isAbsent: false }]]), scale);
    expect(r.subjects[0]!.percentage).toBe(0);
    expect(computeStudentResult([], new Map(), { passingPercent: 0, bands }).isPass).toBe(false);
  });

  it('allows only the listed exam status changes', () => {
    expect(EXAM_TRANSITIONS).toEqual({ DRAFT: ['SCHEDULED'], SCHEDULED: ['DRAFT', 'PUBLISHED'], PUBLISHED: ['SCHEDULED'] });
  });
});

describe('term result', () => {
  const exam = (examId: string, weight: number, obtained: number, opts: { isAbsent?: boolean; maxMarks?: number; passMarks?: number } = {}): TermExamInput => {
    const maxMarks = opts.maxMarks ?? 100;
    const got = opts.isAbsent ? 0 : obtained;
    return {
      examId,
      name: examId,
      weight,
      result: { totalObtained: got, totalMax: maxMarks, subjects: [{ subjectId: 'math', subjectName: 'Mathematics', subjectCode: 'MATH', maxMarks, passMarks: opts.passMarks ?? 40, obtained, isAbsent: !!opts.isAbsent }] },
    };
  };

  it('records each exam per subject, counting an absence as 0', () => {
    const r = computeTermResult([exam('mid', 30, 80), exam('final', 70, 55, { isAbsent: true })], scale);
    expect(r.subjects[0]!.exams).toEqual([
      { obtained: 80, maxMarks: 100, isAbsent: false, percentage: 80 },
      { obtained: 0, maxMarks: 100, isAbsent: true, percentage: 0 },
    ]);
    expect(r.percentage).toBe(24);
    expect(r).toMatchObject({ isPass: false, grade: null, gradePoint: null });
    expect(r.subjects[0]!.grade).toBeNull();
  });

  it('passes a subject exactly at its weighted pass mark and the overall at the passing percentage', () => {
    const r = computeTermResult([exam('mid', 50, 40), exam('final', 50, 40)], scale);
    expect(r.subjects[0]).toMatchObject({ percentage: 40, passPercentage: 40, isPass: true, grade: 'C' });
    expect(r).toMatchObject({ percentage: 40, isPass: true, grade: 'C', gradePoint: 2, isComplete: true });
  });

  it('is 0% and failed with no results at all, and handles zero weights and zero-mark subjects', () => {
    const r = computeTermResult([{ examId: 'mid', name: 'mid', weight: 100, result: null }], { passingPercent: 0, bands });
    expect(r).toMatchObject({ percentage: 0, isPass: false, isComplete: false, subjects: [] });
    const zero = computeTermResult([exam('mid', 0, 50)], { passingPercent: 0, bands });
    expect(zero.percentage).toBe(0);
    const noMarks = computeTermResult([exam('mid', 100, 0, { maxMarks: 0, passMarks: 0 })], { passingPercent: 0, bands });
    expect(noMarks.subjects[0]!.exams[0]!.percentage).toBe(0);
  });
});
