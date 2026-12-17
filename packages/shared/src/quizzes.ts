// Phase C — Quizzes: question types, statuses and the pure auto-grading used by the API (and shown in the UI).

import { round2 } from './assessment.js';

export const QUESTION_TYPES = ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SINGLE_CHOICE: 'Single choice',
  MULTIPLE_CHOICE: 'Multiple choice',
  TRUE_FALSE: 'True / false',
  SHORT_ANSWER: 'Short answer',
};

export const QUESTION_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];
export const QUESTION_DIFFICULTY_LABELS: Record<QuestionDifficulty, string> = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' };

export const QUIZ_STATUSES = ['DRAFT', 'PUBLISHED', 'CLOSED'] as const;
export type QuizStatus = (typeof QUIZ_STATUSES)[number];
export const QUIZ_STATUS_LABELS: Record<QuizStatus, string> = { DRAFT: 'Draft', PUBLISHED: 'Published', CLOSED: 'Closed' };

export const QUIZ_ATTEMPT_STATUSES = ['IN_PROGRESS', 'SUBMITTED'] as const;
export type QuizAttemptStatus = (typeof QUIZ_ATTEMPT_STATUSES)[number];
export const QUIZ_ATTEMPT_STATUS_LABELS: Record<QuizAttemptStatus, string> = { IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted' };

/** The fixed options of a true/false question. */
export const TRUE_FALSE_OPTIONS = [
  { id: 'true', text: 'True' },
  { id: 'false', text: 'False' },
] as const;

/** Seconds after the deadline during which a last autosave or submit is still accepted (network latency). */
export const QUIZ_GRACE_SECONDS = 30;

export interface QuizOption {
  id: string;
  text: string;
}

export interface GradableQuestion {
  id: string;
  type: QuestionType;
  marks: number;
  correctOptionIds: readonly string[];
  acceptedAnswers: readonly string[];
}

export interface QuizResponse {
  selectedOptionIds: readonly string[];
  textAnswer: string | null;
}

export interface GradedAnswer {
  questionId: string;
  /** null = needs a teacher's judgement (short answer without a matching accepted answer list). */
  isCorrect: boolean | null;
  marksAwarded: number | null;
}

/** Normalizes a typed answer for comparison: case, surrounding spaces, inner whitespace and trailing punctuation. */
export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?,;:]+$/u, '')
    .trim();
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
};

/**
 * Auto-grades one answer.
 * - Choice and true/false questions: all-or-nothing on the exact set of selected options (no partial credit).
 * - Short answers: full marks when the normalized answer matches an accepted answer; with no accepted
 *   answers configured the answer is left for the teacher (`isCorrect: null`). A non-matching answer
 *   scores 0 but teachers may still award marks manually.
 * - No response scores 0.
 */
export function gradeAnswer(question: GradableQuestion, response: QuizResponse | undefined): GradedAnswer {
  const base = { questionId: question.id };
  if (question.type === 'SHORT_ANSWER') {
    const text = response?.textAnswer ? normalizeAnswer(response.textAnswer) : '';
    if (!text) return { ...base, isCorrect: false, marksAwarded: 0 };
    if (question.acceptedAnswers.length === 0) return { ...base, isCorrect: null, marksAwarded: null };
    const ok = question.acceptedAnswers.some((a) => normalizeAnswer(a) === text);
    return { ...base, isCorrect: ok, marksAwarded: ok ? question.marks : 0 };
  }
  const selected = response?.selectedOptionIds ?? [];
  if (selected.length === 0) return { ...base, isCorrect: false, marksAwarded: 0 };
  const ok = sameSet(selected, question.correctOptionIds);
  return { ...base, isCorrect: ok, marksAwarded: ok ? question.marks : 0 };
}

export interface QuizScore {
  score: number;
  maxScore: number;
  percentage: number;
  /** Answers still waiting for a teacher's marks. */
  pendingReview: number;
  answers: GradedAnswer[];
}

/** Grades a whole attempt. Pending answers count 0 until a teacher marks them. Exact to 2 decimals. */
export function gradeAttempt(questions: readonly GradableQuestion[], responses: ReadonlyMap<string, QuizResponse>): QuizScore {
  const answers = questions.map((q) => gradeAnswer(q, responses.get(q.id)));
  return summarize(questions, answers);
}

/** Totals for already-graded answers (after a teacher changes marks). */
export function summarize(questions: readonly GradableQuestion[], answers: readonly GradedAnswer[]): QuizScore {
  const hundredths = (n: number) => Math.round(n * 100);
  const maxScore = questions.reduce((sum, q) => sum + hundredths(q.marks), 0) / 100;
  const score = answers.reduce((sum, a) => sum + hundredths(a.marksAwarded ?? 0), 0) / 100;
  return {
    score,
    maxScore,
    percentage: maxScore > 0 ? round2((score / maxScore) * 100) : 0,
    pendingReview: answers.filter((a) => a.marksAwarded === null).length,
    answers: [...answers],
  };
}

/** Where a quiz stands for a student right now. */
export type QuizAvailability = 'UPCOMING' | 'OPEN' | 'ENDED';

export function quizAvailability(quiz: { status: QuizStatus; opensAt: Date | string; closesAt: Date | string }, now: Date = new Date()): QuizAvailability {
  if (quiz.status === 'CLOSED') return 'ENDED';
  if (now < new Date(quiz.opensAt)) return 'UPCOMING';
  if (now > new Date(quiz.closesAt)) return 'ENDED';
  return 'OPEN';
}

/** Fisher–Yates shuffle with an injectable random source (deterministic in tests). */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
