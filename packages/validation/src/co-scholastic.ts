import { z } from 'zod';
import { CO_SCHOLASTIC_MAX_GRADES, coScholasticScaleProblem } from '@school/shared';
import { idSchema, optionalText, queryBoolean, requiredText } from './common.js';

// ── Co-scholastic areas (organization-wide, each with its own grade scale) ────
const gradeOption = z.object({
  grade: requiredText('Grade', 10),
  descriptor: requiredText('Descriptor', 80),
});

export const coScholasticAreaSchema = z.object({
  name: requiredText('Name', 80),
  description: optionalText(300),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
  grades: z
    .array(gradeOption)
    .max(CO_SCHOLASTIC_MAX_GRADES)
    .superRefine((grades, ctx) => {
      const problem = coScholasticScaleProblem(grades);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
});
export type CoScholasticAreaInput = z.infer<typeof coScholasticAreaSchema>;

export const coScholasticAreaListQuerySchema = z.object({ includeInactive: queryBoolean.optional() });
export type CoScholasticAreaListQuery = z.infer<typeof coScholasticAreaListQuerySchema>;

// ── Grades of one section for one term result ─────────────────────────────────
export const saveCoScholasticSchema = z.object({
  records: z
    .array(
      z.object({
        studentId: idSchema,
        areaId: idSchema,
        /** null clears a grade that was entered before. */
        grade: z.string().trim().max(10).nullable().transform((v) => (v ? v : null)),
        remarks: optionalText(200),
      }),
    )
    .min(1, 'Enter at least one grade')
    .max(3000)
    .refine((r) => new Set(r.map((x) => `${x.studentId}:${x.areaId}`)).size === r.length, 'A student has the same area more than once'),
});
export type SaveCoScholasticInput = z.infer<typeof saveCoScholasticSchema>;
