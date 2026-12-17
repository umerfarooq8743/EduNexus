import { describe, expect, it } from 'vitest';
import { bankItemSchema, createQuizSchema, gradeAttemptSchema, quizQuestionSchema, saveAnswersSchema } from './quizzes.js';

const id = '0190a000-0000-7000-8000-000000000001';
const choice = (extra: object = {}) => ({
  type: 'SINGLE_CHOICE',
  text: 'Capital of Pakistan?',
  options: [
    { id: 'a', text: 'Lahore' },
    { id: 'b', text: 'Islamabad' },
  ],
  correctOptionIds: ['b'],
  marks: '2',
  ...extra,
});

describe('quiz questions', () => {
  it('accepts a valid single-choice question and coerces marks', () => {
    const q = quizQuestionSchema.parse(choice());
    expect(q.marks).toBe(2);
    expect(q.acceptedAnswers).toEqual([]);
  });

  it('enforces type rules', () => {
    expect(quizQuestionSchema.safeParse(choice({ correctOptionIds: ['a', 'b'] })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ correctOptionIds: ['z'] })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ options: [{ id: 'a', text: 'Only' }], correctOptionIds: ['a'] })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ options: [{ id: 'a', text: 'Same' }, { id: 'b', text: 'same' }] })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ type: 'MULTIPLE_CHOICE', correctOptionIds: [] })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ marks: 0 })).success).toBe(false);
    expect(quizQuestionSchema.safeParse(choice({ marks: 1.255 })).success).toBe(false);
  });

  it('normalizes true/false and short answers', () => {
    const tf = quizQuestionSchema.parse({ type: 'TRUE_FALSE', text: 'The sun is a star.', correctOptionIds: ['true'], marks: 1, options: [{ id: 'x', text: 'junk' }] });
    expect(tf.options.map((o) => o.id)).toEqual(['true', 'false']);
    expect(quizQuestionSchema.safeParse({ type: 'TRUE_FALSE', text: 'x', correctOptionIds: [], marks: 1 }).success).toBe(false);
    const sa = quizQuestionSchema.parse({ type: 'SHORT_ANSWER', text: 'Name the process.', options: [{ id: 'a', text: 'x' }], correctOptionIds: ['a'], acceptedAnswers: [' photosynthesis '], marks: 3 });
    expect(sa).toMatchObject({ options: [], correctOptionIds: [], acceptedAnswers: ['photosynthesis'] });
  });

  it('requires a subject and campus for bank items', () => {
    expect(bankItemSchema.safeParse(choice()).success).toBe(false);
    expect(bankItemSchema.parse({ ...choice(), campusId: id, subjectId: id })).toMatchObject({ difficulty: 'MEDIUM', classId: null });
  });
});

describe('quizzes', () => {
  const base = { sectionId: id, subjectId: id, title: 'Weekly quiz', opensAt: '2026-12-10T09:00:00.000Z', closesAt: '2026-12-10T10:00:00.000Z' };
  it('validates the window, limits and defaults', () => {
    expect(createQuizSchema.parse({ ...base, timeLimitMinutes: '' })).toMatchObject({ timeLimitMinutes: null, maxAttempts: 1, shuffleQuestions: false, showAnswers: true });
    expect(createQuizSchema.safeParse({ ...base, closesAt: base.opensAt }).success).toBe(false);
    expect(createQuizSchema.safeParse({ ...base, opensAt: '2026-12-10 09:00' }).success).toBe(false);
    expect(createQuizSchema.safeParse({ ...base, maxAttempts: 11 }).success).toBe(false);
    expect(createQuizSchema.safeParse({ ...base, timeLimitMinutes: 2.5 }).success).toBe(false);
  });
});

describe('attempts', () => {
  it('cleans answers and rejects duplicates', () => {
    expect(saveAnswersSchema.parse({ answers: [{ questionId: id, textAnswer: '   ' }] }).answers[0]).toEqual({ questionId: id, selectedOptionIds: [], textAnswer: null });
    expect(saveAnswersSchema.safeParse({ answers: [{ questionId: id }, { questionId: id }] }).success).toBe(false);
    expect(gradeAttemptSchema.safeParse({ grades: [{ questionId: id, marksAwarded: -1 }] }).success).toBe(false);
    expect(gradeAttemptSchema.parse({ grades: [{ questionId: id, marksAwarded: '2.5' }] }).grades[0]!.marksAwarded).toBe(2.5);
  });
});
