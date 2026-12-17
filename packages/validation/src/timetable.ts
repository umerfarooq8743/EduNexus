import { z } from 'zod';
import { TIMETABLE_STATUSES, WEEKDAYS } from '@school/shared';
import { idSchema, listQuerySchema, requiredText } from './common.js';

/** Generate a timetable with the CP-SAT solver for one campus and academic year. */
export const generateTimetableSchema = z.object({
  campusId: idSchema,
  academicYearId: idSchema,
  name: requiredText('Name', 120),
  timeLimitSeconds: z.coerce.number().int().min(5, 'At least 5 seconds').max(120, 'At most 120 seconds').default(20),
});
export type GenerateTimetableInput = z.infer<typeof generateTimetableSchema>;

export const timetableCheckQuerySchema = z.object({ campusId: idSchema, academicYearId: idSchema });
export type TimetableCheckQuery = z.infer<typeof timetableCheckQuerySchema>;

export const timetableListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  academicYearId: idSchema.optional(),
  status: z.enum(TIMETABLE_STATUSES).optional(),
});
export type TimetableListQuery = z.infer<typeof timetableListQuerySchema>;

/** Move one lesson of a draft to another weekday and period. */
export const moveLessonSchema = z.object({ weekday: z.enum(WEEKDAYS), periodId: idSchema });
export type MoveLessonInput = z.infer<typeof moveLessonSchema>;
