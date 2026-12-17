import { z } from 'zod';
import { QUESTION_DIFFICULTIES, QUESTION_TYPES, QUIZ_STATUSES, TRUE_FALSE_OPTIONS } from '@school/shared';
import { emailSchema, idSchema, listQuerySchema, optionalText, requiredText } from './common.js';

/** Marks with at most two decimals, greater than 0. */
const questionMarks = z.coerce
  .number({ message: 'Enter a number' })
  .gt(0, 'Marks must be more than 0')
  .max(100, 'At most 100 marks per question')
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');

const awardedMarks = z.coerce
  .number({ message: 'Enter a number' })
  .min(0, 'Marks cannot be negative')
  .max(100, 'At most 100 marks per question')
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');

const optionId = z.string().trim().min(1).max(20);
const optionSchema = z.object({ id: optionId, text: requiredText('Option', 500) });

const questionFields = {
  type: z.enum(QUESTION_TYPES),
  text: requiredText('Question', 2000),
  options: z.array(optionSchema).max(8, 'At most 8 options').default([]),
  correctOptionIds: z.array(optionId).max(8).default([]),
  acceptedAnswers: z.array(z.string().trim().min(1).max(200)).max(10, 'At most 10 accepted answers').default([]),
  marks: questionMarks,
  explanation: optionalText(2000),
};

type QuestionShape = z.infer<z.ZodObject<typeof questionFields>>;

/** Type-specific rules shared by bank items and quiz questions. */
function checkQuestion(q: QuestionShape, ctx: z.RefinementCtx) {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (q.type === 'SHORT_ANSWER') return;
  if (q.type === 'TRUE_FALSE') {
    if (q.correctOptionIds.length !== 1 || !['true', 'false'].includes(q.correctOptionIds[0]!)) issue('correctOptionIds', 'Choose whether the statement is true or false');
    return;
  }
  if (q.options.length < 2) issue('options', 'Add at least 2 options');
  const ids = q.options.map((o) => o.id);
  if (new Set(ids).size !== ids.length) issue('options', 'Option identifiers must be unique');
  const texts = q.options.map((o) => o.text.toLowerCase());
  if (new Set(texts).size !== texts.length) issue('options', 'Options must be different from each other');
  if (q.correctOptionIds.some((id) => !ids.includes(id))) issue('correctOptionIds', 'A correct answer must be one of the options');
  if (q.type === 'SINGLE_CHOICE' && q.correctOptionIds.length !== 1) issue('correctOptionIds', 'Mark exactly one correct option');
  if (q.type === 'MULTIPLE_CHOICE' && q.correctOptionIds.length < 1) issue('correctOptionIds', 'Mark at least one correct option');
}

/** Drops fields that don't apply to the type so stored questions are always consistent. */
function normalizeQuestion<T extends QuestionShape>(q: T): T {
  if (q.type === 'SHORT_ANSWER') return { ...q, options: [], correctOptionIds: [] };
  if (q.type === 'TRUE_FALSE') return { ...q, options: TRUE_FALSE_OPTIONS.map((o) => ({ ...o })), acceptedAnswers: [] };
  return { ...q, acceptedAnswers: [], correctOptionIds: [...new Set(q.correctOptionIds)] };
}

export const quizQuestionSchema = z.object(questionFields).superRefine(checkQuestion).transform(normalizeQuestion);
export type QuizQuestionInput = z.infer<typeof quizQuestionSchema>;

// ── Question bank ────────────────────────────────────────────────────────────
const bankFields = {
  subjectId: idSchema,
  classId: idSchema.nullish().transform((v) => v ?? null),
  difficulty: z.enum(QUESTION_DIFFICULTIES).default('MEDIUM'),
  ...questionFields,
};

export const bankItemSchema = z
  .object({ campusId: idSchema, ...bankFields })
  .superRefine(checkQuestion)
  .transform(normalizeQuestion);
export type BankItemInput = z.infer<typeof bankItemSchema>;

export const updateBankItemSchema = z.object(bankFields).superRefine(checkQuestion).transform(normalizeQuestion);
export type UpdateBankItemInput = z.infer<typeof updateBankItemSchema>;

export const bankListQuerySchema = listQuerySchema.extend({
  subjectId: idSchema.optional(),
  classId: idSchema.optional(),
  type: z.enum(QUESTION_TYPES).optional(),
  difficulty: z.enum(QUESTION_DIFFICULTIES).optional(),
});
export type BankListQuery = z.infer<typeof bankListQuerySchema>;

// ── Quizzes ──────────────────────────────────────────────────────────────────
const instant = z.iso.datetime({ offset: true, message: 'Enter a valid date and time' });
const quizFields = {
  title: requiredText('Title', 160),
  instructions: optionalText(4000),
  opensAt: instant,
  closesAt: instant,
  timeLimitMinutes: z
    .preprocess((v) => (v === '' ? null : v), z.coerce.number().int('Use whole minutes').min(1, 'At least 1 minute').max(600, 'At most 600 minutes').nullish())
    .transform((v) => v ?? null),
  maxAttempts: z.coerce.number().int().min(1, 'At least 1 attempt').max(10, 'At most 10 attempts').default(1),
  shuffleQuestions: z.boolean().default(false),
  showAnswers: z.boolean().default(true),
};
const windowOrder = { message: 'The quiz must close after it opens', path: ['closesAt'] };

export const createQuizSchema = z
  .object({ sectionId: idSchema, subjectId: idSchema, ...quizFields })
  .refine((v) => new Date(v.closesAt) > new Date(v.opensAt), windowOrder);
export type CreateQuizInput = z.infer<typeof createQuizSchema>;

export const updateQuizSchema = z
  .object(quizFields)
  .partial()
  .refine((v) => !v.opensAt || !v.closesAt || new Date(v.closesAt) > new Date(v.opensAt), windowOrder);
export type UpdateQuizInput = z.infer<typeof updateQuizSchema>;

export const quizListQuerySchema = listQuerySchema.extend({
  sectionId: idSchema.optional(),
  subjectId: idSchema.optional(),
  status: z.enum(QUIZ_STATUSES).optional(),
});
export type QuizListQuery = z.infer<typeof quizListQuerySchema>;

const uniqueIds = (label: string, max: number) =>
  z
    .array(idSchema)
    .min(1, `Choose at least one ${label}`)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, `A ${label} appears more than once`);

export const fromBankSchema = z.object({ itemIds: uniqueIds('question', 100) });
export type FromBankInput = z.infer<typeof fromBankSchema>;

export const reorderQuestionsSchema = z.object({ questionIds: uniqueIds('question', 200) });
export type ReorderQuestionsInput = z.infer<typeof reorderQuestionsSchema>;

// ── Attempts ─────────────────────────────────────────────────────────────────
export const saveAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: idSchema,
        selectedOptionIds: z.array(optionId).max(8).default([]),
        textAnswer: z
          .string()
          .max(2000, 'Answers are limited to 2000 characters')
          .nullish()
          .transform((v) => (v?.trim() ? v : null)),
      }),
    )
    .max(200)
    .refine((a) => new Set(a.map((x) => x.questionId)).size === a.length, 'A question appears more than once'),
});
export type SaveAnswersInput = z.infer<typeof saveAnswersSchema>;

export const gradeAttemptSchema = z.object({
  grades: z
    .array(z.object({ questionId: idSchema, marksAwarded: awardedMarks }))
    .min(1)
    .max(200)
    .refine((g) => new Set(g.map((x) => x.questionId)).size === g.length, 'A question appears more than once'),
});
export type GradeAttemptInput = z.infer<typeof gradeAttemptSchema>;

// ── Student login accounts ───────────────────────────────────────────────────
export const linkStudentAccountSchema = z.object({ email: emailSchema });
export type LinkStudentAccountInput = z.infer<typeof linkStudentAccountSchema>;
