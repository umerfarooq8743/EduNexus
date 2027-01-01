import { z } from 'zod';
import { ANALYTICS_EXPORT_VIEWS, REPORT_FORMATS, RISK_LEVELS } from '@school/shared';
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

/** Trend of stored daily snapshots: a section, or a campus's totals (campus-wide access only). */
export const analyticsHistoryQuerySchema = z
  .object({
    campusId: idSchema.optional(),
    sectionId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: 'The end date must be on or after the start date' });
export type AnalyticsHistoryQuery = z.infer<typeof analyticsHistoryQuerySchema>;

/** Take today's snapshot now, for one campus or every campus in view. */
export const analyticsSnapshotSchema = z.object({ campusId: idSchema.optional() });
export type AnalyticsSnapshotInput = z.infer<typeof analyticsSnapshotSchema>;

/** One analytics view as a file, with the same filters as on screen. */
export const analyticsExportSchema = z
  .object({
    view: z.enum(ANALYTICS_EXPORT_VIEWS),
    format: z.enum(REPORT_FORMATS).default('XLSX'),
    campusId: idSchema.optional(),
    sectionId: idSchema.optional(),
    level: z.enum(RISK_LEVELS).optional(),
    search: z.string().trim().max(100).optional(),
    academicYearId: idSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: 'The end date must be on or after the start date' });
export type AnalyticsExportInput = z.infer<typeof analyticsExportSchema>;
