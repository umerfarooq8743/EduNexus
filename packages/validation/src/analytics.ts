import { z } from 'zod';
import { RISK_LEVELS } from '@school/shared';
import { dateSchema, idSchema, listQuerySchema } from './common.js';

/** Campus/section filter shared by every analytics view. */
export const analyticsFilterSchema = z.object({
  campusId: idSchema.optional(),
  sectionId: idSchema.optional(),
});
export type AnalyticsFilterInput = z.infer<typeof analyticsFilterSchema>;

export const atRiskQuerySchema = listQuerySchema.pick({ page: true, pageSize: true, search: true }).extend({
  campusId: idSchema.optional(),
  sectionId: idSchema.optional(),
  level: z.enum(RISK_LEVELS).optional(),
});
export type AtRiskQuery = z.infer<typeof atRiskQuerySchema>;

/** Campus comparison: one academic year, plus a date range for attendance, collections and payroll. */
export const campusComparisonQuerySchema = z
  .object({
    academicYearId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: 'The end date must be on or after the start date' });
export type CampusComparisonQuery = z.infer<typeof campusComparisonQuerySchema>;
