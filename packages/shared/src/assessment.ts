// Phase C — Assessment: labels, status rules and the pure result calculation shared by API and UI.

export const EXAM_TYPES = ['UNIT_TEST', 'MIDTERM', 'FINAL', 'MOCK', 'OTHER'] as const;
export type ExamType = (typeof EXAM_TYPES)[number];
export const EXAM_TYPE_LABELS: Record<ExamType, string> = {
  UNIT_TEST: 'Unit test',
  MIDTERM: 'Mid-term',
  FINAL: 'Final',
  MOCK: 'Mock / pre-board',
  OTHER: 'Other',
};

export const EXAM_STATUSES = ['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];
export const EXAM_STATUS_LABELS: Record<ExamStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  PUBLISHED: 'Results published',
};

export const MARK_SHEET_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED'] as const;
export type MarkSheetStatus = (typeof MARK_SHEET_STATUSES)[number];
export const MARK_SHEET_STATUS_LABELS: Record<MarkSheetStatus, string> = {
  DRAFT: 'In progress',
  SUBMITTED: 'Awaiting approval',
  APPROVED: 'Approved',
};

export const ASSIGNMENT_STATUSES = ['OPEN', 'CLOSED'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = { OPEN: 'Open', CLOSED: 'Closed' };

export const SUBMISSION_STATUSES = ['PENDING', 'SUBMITTED', 'LATE', 'GRADED', 'MISSING'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export const SUBMISSION_STATUS_LABELS: Record<SubmissionStatus, string> = {
  PENDING: 'Not yet submitted',
  SUBMITTED: 'Submitted',
  LATE: 'Submitted late',
  GRADED: 'Graded',
  MISSING: 'Missing',
};

/** Round half away from zero to 2 decimals without binary floating-point drift (e.g. 1.005 → 1.01). */
export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * 100 + 1e-9)) / 100;
}

export interface GradeBandInput {
  grade: string;
  minPercent: number;
  maxPercent: number;
  gradePoint: number | null;
  isPassing: boolean;
  remark?: string | null;
}

/**
 * Grade for a percentage: the band with the highest minimum at or below the percentage.
 * Using the minimum only makes gaps between bands (e.g. 79.99 vs 80) impossible to fall through.
 */
export function gradeFor(percentage: number, bands: readonly GradeBandInput[]): GradeBandInput | null {
  let best: GradeBandInput | null = null;
  for (const band of bands) {
    if (band.minPercent <= percentage && (best === null || band.minPercent > best.minPercent)) best = band;
  }
  return best;
}

/** Standard competition ranking ("1224"): equal scores share a rank, the next rank skips. Higher is better. */
export function competitionRanks<K>(items: readonly { key: K; score: number }[]): Map<K, number> {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const ranks = new Map<K, number>();
  sorted.forEach((item, index) => {
    const previous = sorted[index - 1];
    ranks.set(item.key, previous && previous.score === item.score ? ranks.get(previous.key)! : index + 1);
  });
  return ranks;
}

export interface ResultPaperInput {
  paperId: string;
  subjectName: string;
  subjectCode: string;
  maxMarks: number;
  passMarks: number;
}

export interface ResultMarkInput {
  marksObtained: number | null;
  isAbsent: boolean;
}

export interface SubjectResult {
  paperId: string;
  subjectName: string;
  subjectCode: string;
  maxMarks: number;
  passMarks: number;
  obtained: number;
  isAbsent: boolean;
  percentage: number;
  grade: string | null;
  isPass: boolean;
}

export interface StudentResult {
  totalObtained: number;
  totalMax: number;
  percentage: number;
  grade: string | null;
  gradePoint: number | null;
  isPass: boolean;
  /** Papers without a mark (incomplete data); publication requires this to be empty. */
  missingPaperIds: string[];
  subjects: SubjectResult[];
}

/**
 * Compute one student's exam result.
 * - Absent counts as 0 and fails that paper.
 * - The student passes only if every paper is passed AND the overall percentage reaches the scale's pass mark.
 * - Arithmetic is done in hundredths so totals are exact for marks with up to 2 decimals.
 */
export function computeStudentResult(
  papers: readonly ResultPaperInput[],
  marks: ReadonlyMap<string, ResultMarkInput>,
  scale: { passingPercent: number; bands: readonly GradeBandInput[] },
): StudentResult {
  let obtainedCents = 0;
  let maxCents = 0;
  const missingPaperIds: string[] = [];
  const subjects: SubjectResult[] = papers.map((paper) => {
    const mark = marks.get(paper.paperId);
    if (!mark) missingPaperIds.push(paper.paperId);
    const isAbsent = mark?.isAbsent ?? false;
    const obtained = mark && !mark.isAbsent ? (mark.marksObtained ?? 0) : 0;
    obtainedCents += Math.round(obtained * 100);
    maxCents += Math.round(paper.maxMarks * 100);
    const percentage = paper.maxMarks > 0 ? round2((obtained / paper.maxMarks) * 100) : 0;
    return {
      paperId: paper.paperId,
      subjectName: paper.subjectName,
      subjectCode: paper.subjectCode,
      maxMarks: paper.maxMarks,
      passMarks: paper.passMarks,
      obtained,
      isAbsent,
      percentage,
      grade: gradeFor(percentage, scale.bands)?.grade ?? null,
      isPass: !!mark && !isAbsent && obtained >= paper.passMarks,
    };
  });
  const totalObtained = obtainedCents / 100;
  const totalMax = maxCents / 100;
  const percentage = maxCents > 0 ? round2((obtainedCents / maxCents) * 100) : 0;
  const band = gradeFor(percentage, scale.bands);
  return {
    totalObtained,
    totalMax,
    percentage,
    grade: band?.grade ?? null,
    gradePoint: band?.gradePoint ?? null,
    isPass: subjects.length > 0 && subjects.every((s) => s.isPass) && percentage >= scale.passingPercent,
    missingPaperIds,
    subjects,
  };
}

/** Allowed exam status changes; publishing and withdrawing go through the results endpoints. */
export const EXAM_TRANSITIONS: Record<ExamStatus, readonly ExamStatus[]> = {
  DRAFT: ['SCHEDULED'],
  SCHEDULED: ['DRAFT', 'PUBLISHED'],
  PUBLISHED: ['SCHEDULED'],
};
