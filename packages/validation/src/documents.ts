import { z } from 'zod';
import { DOCUMENT_CATEGORIES } from '@school/shared';
import { idSchema, listQuerySchema, requiredText } from './common.js';

/** The text fields sent with an uploaded file. The campus comes from the student or employee when there is one. */
export const documentUploadSchema = z
  .object({ title: requiredText('Title', 150), category: z.enum(DOCUMENT_CATEGORIES), campusId: idSchema.optional(), studentId: idSchema.optional(), employeeId: idSchema.optional() })
  .refine((v) => [v.campusId, v.studentId, v.employeeId].filter(Boolean).length === 1, { path: ['campusId'], message: 'Choose a campus, a student or an employee' })
  .refine((v) => v.category !== 'MEDICAL' || v.studentId, { path: ['category'], message: 'Medical documents belong to a student' });
export type DocumentUploadInput = z.infer<typeof documentUploadSchema>;

export const documentListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  studentId: idSchema.optional(),
  employeeId: idSchema.optional(),
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  about: z.enum(['CAMPUS', 'STUDENT', 'EMPLOYEE']).optional(),
});
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;
