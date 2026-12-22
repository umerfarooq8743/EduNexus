import { z } from 'zod';
import { ASSIGNMENT_STATUSES, EXAM_STATUSES, EXAM_TYPES, SUBMISSION_STATUSES, weightsProblem } from '@school/shared';
import { dateSchema, idSchema, listQuerySchema, optionalText, requiredText, timeSchema } from './common.js';

/** Marks with at most two decimals, e.g. 47.5 or 33.25. */
const marksValue = z.coerce
  .number({ message: 'Enter a number' })
  .min(0, 'Marks cannot be negative')
  .max(1000, 'Marks are too large')
  .refine((v) => Number.isInteger(Math.round(v * 100)) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');

const optionalId = idSchema.nullish().transform((v) => v ?? null);
const blankToNull = (v: unknown) => (v === '' ? null : v);

// ── Exams ────────────────────────────────────────────────────────────────────
const examFields = {
  academicYearId: idSchema,
  academicSessionId: optionalId,
  gradingScaleId: idSchema,
  name: requiredText('Exam name', 120),
  type: z.enum(EXAM_TYPES),
  startDate: dateSchema,
  endDate: dateSchema,
  instructions: optionalText(2000),
};
const dateOrder = { message: 'The end date must be on or after the start date', path: ['endDate'] };

export const createExamSchema = z
  .object({ campusId: idSchema, ...examFields })
  .refine((v) => v.endDate >= v.startDate, dateOrder);
export type CreateExamInput = z.infer<typeof createExamSchema>;

export const updateExamSchema = z
  .object(examFields)
  .omit({ academicYearId: true })
  .partial()
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, dateOrder);
export type UpdateExamInput = z.infer<typeof updateExamSchema>;

export const examStatusSchema = z.object({ status: z.enum(['DRAFT', 'SCHEDULED']) });
export type ExamStatusInput = z.infer<typeof examStatusSchema>;

export const examListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  academicYearId: idSchema.optional(),
  status: z.enum(EXAM_STATUSES).optional(),
});
export type ExamListQuery = z.infer<typeof examListQuerySchema>;

// ── Papers (exam schedule) ───────────────────────────────────────────────────
const paperFields = {
  paperDate: z.preprocess(blankToNull, dateSchema.nullish()).transform((v) => v ?? null),
  startTime: z.preprocess(blankToNull, timeSchema.nullish()).transform((v) => v ?? null),
  durationMinutes: z.preprocess(blankToNull, z.coerce.number().int().min(1).max(600).nullish()).transform((v) => v ?? null),
  maxMarks: marksValue.refine((v) => v > 0, 'Maximum marks must be more than 0'),
  passMarks: marksValue,
};
const passWithinMax = { message: 'Pass marks cannot exceed the maximum marks', path: ['passMarks'] };

export const examPaperSchema = z
  .object({ classId: idSchema, subjectId: idSchema, ...paperFields })
  .refine((v) => v.passMarks <= v.maxMarks, passWithinMax);
export type ExamPaperInput = z.infer<typeof examPaperSchema>;

export const updateExamPaperSchema = z
  .object(paperFields)
  .partial()
  .refine((v) => v.passMarks === undefined || v.maxMarks === undefined || v.passMarks <= v.maxMarks, passWithinMax);
export type UpdateExamPaperInput = z.infer<typeof updateExamPaperSchema>;

/** Create one paper per curriculum subject for each class (skips papers that already exist). */
export const papersFromCurriculumSchema = z
  .object({
    classIds: z.array(idSchema).min(1, 'Choose at least one class').max(50),
    maxMarks: paperFields.maxMarks,
    passMarks: paperFields.passMarks,
  })
  .refine((v) => v.passMarks <= v.maxMarks, passWithinMax);
export type PapersFromCurriculumInput = z.infer<typeof papersFromCurriculumSchema>;

// ── Marks ────────────────────────────────────────────────────────────────────
export const saveMarksSchema = z.object({
  records: z
    .array(
      z
        .object({
          studentId: idSchema,
          /** null and not absent = not entered yet (clears an existing draft mark). */
          marksObtained: z.preprocess(blankToNull, marksValue.nullable()),
          isAbsent: z.boolean().default(false),
          remarks: optionalText(300),
        })
        .refine((r) => !r.isAbsent || r.marksObtained === null, { message: 'An absent student has no marks', path: ['marksObtained'] }),
    )
    .min(1, 'Enter marks for at least one student')
    .max(200)
    .refine((r) => new Set(r.map((x) => x.studentId)).size === r.length, 'A student appears more than once'),
});
export type SaveMarksInput = z.infer<typeof saveMarksSchema>;

export const reviewMarkSheetSchema = z
  .object({ decision: z.enum(['APPROVE', 'RETURN']), note: optionalText(500) })
  .refine((v) => v.decision === 'APPROVE' || !!v.note, { message: 'Say what needs to be fixed', path: ['note'] });
export type ReviewMarkSheetInput = z.infer<typeof reviewMarkSheetSchema>;

export const reopenMarkSheetSchema = z.object({ note: requiredText('Reason', 500) });
export type ReopenMarkSheetInput = z.infer<typeof reopenMarkSheetSchema>;

export const markSheetListQuerySchema = z.object({
  examId: idSchema,
  status: z.enum(['DRAFT', 'SUBMITTED', 'APPROVED']).optional(),
});
export type MarkSheetListQuery = z.infer<typeof markSheetListQuerySchema>;

// ── Results ──────────────────────────────────────────────────────────────────
export const withdrawResultsSchema = z.object({ reason: requiredText('Reason', 500) });
export type WithdrawResultsInput = z.infer<typeof withdrawResultsSchema>;

export const resultsQuerySchema = z.object({
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
});
export type ResultsQuery = z.infer<typeof resultsQuerySchema>;

// ── Term and annual results ──────────────────────────────────────────────────
const termExams = z
  .array(z.object({ examId: idSchema, weight: marksValue.refine((v) => v > 0 && v <= 100, 'Use a weight above 0 and up to 100') }))
  .min(2, 'Choose at least two exams')
  .max(10)
  .superRefine((v, ctx) => {
    if (new Set(v.map((x) => x.examId)).size !== v.length) ctx.addIssue({ code: 'custom', message: 'Each exam can be used only once' });
    const problem = weightsProblem(v.map((x) => x.weight));
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });
const termFields = { academicSessionId: optionalId, gradingScaleId: idSchema, name: requiredText('Name', 120), exams: termExams };
export const termResultSchema = z.object({ campusId: idSchema, academicYearId: idSchema, ...termFields });
export type TermResultInput = z.infer<typeof termResultSchema>;
export const updateTermResultSchema = z.object(termFields);
export type UpdateTermResultInput = z.infer<typeof updateTermResultSchema>;

/** Report cards for one student or for a whole section. */
export const reportCardsQuerySchema = z
  .object({ studentId: idSchema.optional(), sectionId: idSchema.optional() })
  .refine((v) => !!v.studentId !== !!v.sectionId, { message: 'Choose a student or a section', path: ['sectionId'] });
export type ReportCardsQuery = z.infer<typeof reportCardsQuerySchema>;

// ── Assignments ──────────────────────────────────────────────────────────────
const assignmentFields = {
  sectionId: idSchema,
  subjectId: idSchema,
  title: requiredText('Title', 160),
  instructions: optionalText(4000),
  assignedDate: dateSchema,
  dueDate: dateSchema,
  maxMarks: z.preprocess(blankToNull, marksValue.refine((v) => v > 0, 'Maximum marks must be more than 0').nullish()).transform((v) => v ?? null),
};
const dueAfterAssigned = { message: 'The due date must be on or after the assigned date', path: ['dueDate'] };

export const assignmentSchema = z.object(assignmentFields).refine((v) => v.dueDate >= v.assignedDate, dueAfterAssigned);
export type AssignmentInput = z.infer<typeof assignmentSchema>;

export const updateAssignmentSchema = z
  .object(assignmentFields)
  .omit({ sectionId: true, subjectId: true })
  .partial()
  .extend({ status: z.enum(ASSIGNMENT_STATUSES).optional() })
  .refine((v) => !v.assignedDate || !v.dueDate || v.dueDate >= v.assignedDate, dueAfterAssigned);
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;

export const assignmentListQuerySchema = listQuerySchema.extend({
  sectionId: idSchema.optional(),
  subjectId: idSchema.optional(),
  status: z.enum(ASSIGNMENT_STATUSES).optional(),
});
export type AssignmentListQuery = z.infer<typeof assignmentListQuerySchema>;

export const gradeSubmissionsSchema = z.object({
  records: z
    .array(
      z.object({
        studentId: idSchema,
        status: z.enum(SUBMISSION_STATUSES),
        submittedOn: z.preprocess(blankToNull, dateSchema.nullish()).transform((v) => v ?? null),
        marks: z.preprocess(blankToNull, marksValue.nullish()).transform((v) => v ?? null),
        feedback: optionalText(1000),
      }),
    )
    .min(1)
    .max(200)
    .refine((r) => new Set(r.map((x) => x.studentId)).size === r.length, 'A student appears more than once'),
});
export type GradeSubmissionsInput = z.infer<typeof gradeSubmissionsSchema>;
