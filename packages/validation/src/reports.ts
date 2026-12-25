import { z } from 'zod';
import { REPORT_DATASET_KEYS, REPORT_FORMATS, REPORT_FREQUENCIES } from '@school/shared';
import { listQuerySchema, optionalText, requiredText } from './common.js';

const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/, 'Unknown field').max(40);

/** A report to run: dataset, chosen columns, filter values and sort. Keys are checked against the dataset. */
export const runReportSchema = z.object({
  dataset: z.enum(REPORT_DATASET_KEYS),
  columns: z.array(key).min(1, 'Choose at least one column').max(30),
  filters: z.record(key, z.string().trim().max(100)).default({}),
  sortBy: key.nullish(),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});
export type RunReportInput = z.infer<typeof runReportSchema>;

export const exportReportSchema = runReportSchema.extend({ format: z.enum(REPORT_FORMATS).default('CSV') });
export type ExportReportInput = z.infer<typeof exportReportSchema>;

/** `onDay`: 1 (Monday) to 7 for weekly reports, 1 to 28 for monthly ones. */
export const reportScheduleSchema = z
  .object({ frequency: z.enum(REPORT_FREQUENCIES), onDay: z.coerce.number().int().min(1).max(28).nullish(), format: z.enum(REPORT_FORMATS).default('XLSX') })
  .refine((v) => v.frequency === 'DAILY' || (v.onDay != null && (v.frequency === 'MONTHLY' || v.onDay <= 7)), { path: ['onDay'], message: 'Choose a day' })
  .transform((v) => ({ ...v, onDay: v.frequency === 'DAILY' ? null : v.onDay! }));
export type ReportScheduleInput = z.infer<typeof reportScheduleSchema>;

export const saveReportSchema = runReportSchema.extend({
  name: requiredText('Name', 120),
  description: optionalText(500),
  isShared: z.boolean().default(false),
});
export type SaveReportInput = z.infer<typeof saveReportSchema>;

export const updateReportSchema = z.object({
  name: requiredText('Name', 120).optional(),
  // `.optional()` keeps the description when an update leaves it out.
  description: optionalText(500).optional(),
  isShared: z.boolean().optional(),
  columns: z.array(key).min(1, 'Choose at least one column').max(30).optional(),
  filters: z.record(key, z.string().trim().max(100)).optional(),
  sortBy: key.nullish(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});
export type UpdateReportInput = z.infer<typeof updateReportSchema>;

export const reportListQuerySchema = listQuerySchema.extend({ dataset: z.enum(REPORT_DATASET_KEYS).optional() });
export type ReportListQuery = z.infer<typeof reportListQuerySchema>;
