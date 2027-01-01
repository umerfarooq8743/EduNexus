import { z } from 'zod';
import { TEACHER_PERIOD_PREFERENCES, TIMETABLE_STATUSES, WEEKDAYS } from '@school/shared';
import { idSchema, listQuerySchema, optionalText, requiredText } from './common.js';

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

/** Teachers of a campus and their timetable rules; the year decides who teaches there and how much. */
export const teacherAvailabilityQuerySchema = z.object({ campusId: idSchema, academicYearId: idSchema });
export type TeacherAvailabilityQuery = z.infer<typeof teacherAvailabilityQuerySchema>;

const blankToNull = (v: unknown) => (v === '' ? null : v);
const periodLimit = (max: number, what: string) =>
  z
    .preprocess(blankToNull, z.coerce.number().int('Use a whole number').min(1, 'At least 1').max(max, `At most ${max} periods a ${what}`).nullish())
    .transform((v) => v ?? null);

/** Replaces a teacher's rules at one campus. Periods left out are available; no marks and no limits clears the rules. */
export const teacherAvailabilitySchema = z
  .object({
    campusId: idSchema,
    maxPeriodsPerDay: periodLimit(20, 'day'),
    maxPeriodsPerWeek: periodLimit(80, 'week'),
    note: optionalText(300),
    slots: z
      .array(z.object({ periodId: idSchema, weekday: z.enum(WEEKDAYS), preference: z.enum(TEACHER_PERIOD_PREFERENCES) }))
      .max(500, 'Too many marked periods'),
  })
  .refine((v) => v.maxPeriodsPerDay === null || v.maxPeriodsPerWeek === null || v.maxPeriodsPerDay <= v.maxPeriodsPerWeek, {
    path: ['maxPeriodsPerDay'],
    message: 'The daily limit can’t be more than the weekly limit',
  })
  .refine((v) => new Set(v.slots.map((s) => `${s.periodId}:${s.weekday}`)).size === v.slots.length, { path: ['slots'], message: 'A period is marked twice' });
export type TeacherAvailabilityInput = z.infer<typeof teacherAvailabilitySchema>;

export const doublePeriodsQuerySchema = z.object({ campusId: idSchema });
export type DoublePeriodsQuery = z.infer<typeof doublePeriodsQuerySchema>;

/** How many of a class subject's weekly periods are taught as double periods. */
export const doublePeriodsSchema = z.object({ doublePeriods: z.coerce.number().int('Use a whole number').min(0, 'Can’t be negative').max(10, 'At most 10 double periods') });
export type DoublePeriodsInput = z.infer<typeof doublePeriodsSchema>;
