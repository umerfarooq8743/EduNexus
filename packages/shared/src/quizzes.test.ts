import { describe, expect, it } from 'vitest';
import { gradeAnswer, gradeAttempt, normalizeAnswer, quizAvailability, shuffled, summarize, type GradableQuestion, type QuizResponse } from './quizzes.js';

const single: GradableQuestion = { id: 'q1', type: 'SINGLE_CHOICE', marks: 2, correctOptionIds: ['b'], acceptedAnswers: [] };
const multi: GradableQuestion = { id: 'q2', type: 'MULTIPLE_CHOICE', marks: 3, correctOptionIds: ['a', 'c'], acceptedAnswers: [] };
const tf: GradableQuestion = { id: 'q3', type: 'TRUE_FALSE', marks: 1, correctOptionIds: ['false'], acceptedAnswers: [] };
const short: GradableQuestion = { id: 'q4', type: 'SHORT_ANSWER', marks: 2.5, correctOptionIds: [], acceptedAnswers: ['Islamabad'] };
const open: GradableQuestion = { id: 'q5', type: 'SHORT_ANSWER', marks: 4, correctOptionIds: [], acceptedAnswers: [] };

const r = (selected: string[] = [], text: string | null = null): QuizResponse => ({ selectedOptionIds: selected, textAnswer: text });

describe('normalizeAnswer', () => {
  it('ignores case, spacing and trailing punctuation', () => {
    expect(normalizeAnswer('  Islamabad. ')).toBe('islamabad');
    expect(normalizeAnswer('New   Delhi!')).toBe('new delhi');
    expect(normalizeAnswer('3.14')).toBe('3.14');
  });
});

describe('gradeAnswer', () => {
  it('grades single choice and true/false exactly', () => {
    expect(gradeAnswer(single, r(['b']))).toEqual({ questionId: 'q1', isCorrect: true, marksAwarded: 2 });
    expect(gradeAnswer(single, r(['a']))).toEqual({ questionId: 'q1', isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(tf, r(['false']))).toMatchObject({ isCorrect: true, marksAwarded: 1 });
  });

  it('gives multiple choice all-or-nothing, order independent', () => {
    expect(gradeAnswer(multi, r(['c', 'a']))).toMatchObject({ isCorrect: true, marksAwarded: 3 });
    expect(gradeAnswer(multi, r(['a']))).toMatchObject({ isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(multi, r(['a', 'b', 'c']))).toMatchObject({ isCorrect: false, marksAwarded: 0 });
  });

  it('matches short answers and leaves open ones for the teacher', () => {
    expect(gradeAnswer(short, r([], 'islamabad'))).toMatchObject({ isCorrect: true, marksAwarded: 2.5 });
    expect(gradeAnswer(short, r([], 'Karachi'))).toMatchObject({ isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(open, r([], 'Photosynthesis makes glucose'))).toMatchObject({ isCorrect: null, marksAwarded: null });
  });

  it('scores unanswered questions as zero', () => {
    expect(gradeAnswer(single, undefined)).toMatchObject({ isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(short, r([], '   '))).toMatchObject({ isCorrect: false, marksAwarded: 0 });
    expect(gradeAnswer(open, r([], ''))).toMatchObject({ isCorrect: false, marksAwarded: 0 });
  });
});

describe('gradeAttempt', () => {
  it('totals exactly and counts pending reviews', () => {
    const responses = new Map([
      ['q1', r(['b'])],
      ['q2', r(['a'])],
      ['q3', r(['false'])],
      ['q4', r([], 'ISLAMABAD')],
      ['q5', r([], 'An essay')],
    ]);
    const result = gradeAttempt([single, multi, tf, short, open], responses);
    expect(result).toMatchObject({ score: 5.5, maxScore: 12.5, percentage: 44, pendingReview: 1 });
  });

  it('recomputes after a teacher awards marks', () => {
    const graded = gradeAttempt([short, open], new Map([['q5', r([], 'An essay')]]));
    const after = summarize([short, open], graded.answers.map((a) => (a.questionId === 'q5' ? { ...a, isCorrect: true, marksAwarded: 3.25 } : a)));
    expect(after).toMatchObject({ score: 3.25, maxScore: 6.5, percentage: 50, pendingReview: 0 });
  });

  it('avoids floating point drift', () => {
    const qs = [0.1, 0.2].map((marks, i): GradableQuestion => ({ id: `x${i}`, type: 'SINGLE_CHOICE', marks, correctOptionIds: ['a'], acceptedAnswers: [] }));
    expect(gradeAttempt(qs, new Map(qs.map((q) => [q.id, r(['a'])]))).score).toBe(0.3);
  });
});

describe('quizAvailability', () => {
  const quiz = { status: 'PUBLISHED' as const, opensAt: '2026-12-10T09:00:00Z', closesAt: '2026-12-10T10:00:00Z' };
  it('follows the window and the closed status', () => {
    expect(quizAvailability(quiz, new Date('2026-12-10T08:59:59Z'))).toBe('UPCOMING');
    expect(quizAvailability(quiz, new Date('2026-12-10T09:30:00Z'))).toBe('OPEN');
    expect(quizAvailability(quiz, new Date('2026-12-10T10:00:01Z'))).toBe('ENDED');
    expect(quizAvailability({ ...quiz, status: 'CLOSED' }, new Date('2026-12-10T09:30:00Z'))).toBe('ENDED');
  });
});

describe('shuffled', () => {
  it('keeps every item and does not mutate the input', () => {
    const input = [1, 2, 3, 4, 5];
    let seed = 7;
    const out = shuffled(input, () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});
