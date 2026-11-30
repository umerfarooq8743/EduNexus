import { z } from 'zod';
import { HOLIDAY_TYPES, LOOKUP_TYPES, PERIOD_KINDS, SUBJECT_TYPES, WEEKDAYS } from '@school/shared';
import {
  codeSchema,
  colorSchema,
  dateSchema,
  idSchema,
  listQuerySchema,
  optionalText,
  requiredText,
  timeSchema,
} from './common.js';

const dateRange = <T extends { startDate: string; endDate: string }>(v: T) =>
  v.startDate <= v.endDate;
const dateRangeIssue = {
  message: 'End date must be on or after the start date',
  path: ['endDate'],
};

const timeRange = <T extends { startTime: string; endTime: string }>(v: T) =>
  v.startTime < v.endTime;
const timeRangeIssue = { message: 'End time must be after the start time', path: ['endTime'] };

const sortOrder = z.coerce.number().int().min(0).max(10000).default(0);

// ── Academic years & sessions ────────────────────────────────────────────────
const academicYearBase = z.object({
  name: requiredText('Name', 50),
  code: codeSchema,
  startDate: dateSchema,
  endDate: dateSchema,
  isCurrent: z.boolean().default(false),
});
export const createAcademicYearSchema = academicYearBase.refine(dateRange, dateRangeIssue);
export type CreateAcademicYearInput = z.infer<typeof createAcademicYearSchema>;
export const updateAcademicYearSchema = academicYearBase.partial();
export type UpdateAcademicYearInput = z.infer<typeof updateAcademicYearSchema>;

const academicSessionBase = z.object({
  academicYearId: idSchema,
  name: requiredText('Name', 50),
  code: codeSchema,
  startDate: dateSchema,
  endDate: dateSchema,
  sortOrder,
});
export const createAcademicSessionSchema = academicSessionBase.refine(dateRange, dateRangeIssue);
export type CreateAcademicSessionInput = z.infer<typeof createAcademicSessionSchema>;
export const updateAcademicSessionSchema = academicSessionBase
  .omit({ academicYearId: true })
  .partial();
export type UpdateAcademicSessionInput = z.infer<typeof updateAcademicSessionSchema>;

// ── Classes & sections (campus-scoped) ───────────────────────────────────────
const schoolClassBase = z.object({
  campusId: idSchema,
  name: requiredText('Class name', 50),
  code: codeSchema,
  gradeLevel: z.coerce.number().int().min(-3).max(20),
  description: optionalText(300),
  sortOrder,
});
export const createSchoolClassSchema = schoolClassBase;
export type CreateSchoolClassInput = z.infer<typeof createSchoolClassSchema>;
export const updateSchoolClassSchema = schoolClassBase.omit({ campusId: true }).partial();
export type UpdateSchoolClassInput = z.infer<typeof updateSchoolClassSchema>;

const sectionBase = z.object({
  classId: idSchema,
  name: requiredText('Section name', 30),
  code: codeSchema,
  capacity: z.coerce.number().int().min(1).max(500).default(40),
  roomId: idSchema.nullish().transform((v) => v ?? null),
  shiftId: idSchema.nullish().transform((v) => v ?? null),
});
export const createSectionSchema = sectionBase;
export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export const updateSectionSchema = sectionBase.omit({ classId: true }).partial();
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;

// ── Subjects ─────────────────────────────────────────────────────────────────
const subjectBase = z.object({
  name: requiredText('Subject name', 100),
  code: codeSchema,
  type: z.enum(SUBJECT_TYPES).default('CORE'),
  departmentId: idSchema.nullish().transform((v) => v ?? null),
  description: optionalText(300),
  color: colorSchema.nullish().transform((v) => v ?? null),
  requiresLab: z.boolean().default(false),
});
export const createSubjectSchema = subjectBase;
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;
export const updateSubjectSchema = subjectBase.partial();
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;

// ── Departments & designations ───────────────────────────────────────────────
const departmentBase = z.object({
  name: requiredText('Department name', 100),
  code: codeSchema,
  description: optionalText(300),
});
export const createDepartmentSchema = departmentBase;
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;
export const updateDepartmentSchema = departmentBase.partial();
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;

const designationBase = z.object({
  name: requiredText('Designation name', 100),
  code: codeSchema,
  departmentId: idSchema.nullish().transform((v) => v ?? null),
  isTeaching: z.boolean().default(false),
});
export const createDesignationSchema = designationBase;
export type CreateDesignationInput = z.infer<typeof createDesignationSchema>;
export const updateDesignationSchema = designationBase.partial();
export type UpdateDesignationInput = z.infer<typeof updateDesignationSchema>;

// ── Holidays ─────────────────────────────────────────────────────────────────
const holidayBase = z.object({
  /** null = applies to every campus. */
  campusId: idSchema.nullish().transform((v) => v ?? null),
  name: requiredText('Holiday name', 100),
  type: z.enum(HOLIDAY_TYPES).default('PUBLIC'),
  startDate: dateSchema,
  endDate: dateSchema,
  description: optionalText(300),
});
export const createHolidaySchema = holidayBase.refine(dateRange, dateRangeIssue);
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export const updateHolidaySchema = holidayBase.partial();
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;

// ── Shifts & periods (campus-scoped) ─────────────────────────────────────────
const shiftBase = z.object({
  campusId: idSchema,
  name: requiredText('Shift name', 50),
  code: codeSchema,
  startTime: timeSchema,
  endTime: timeSchema,
  workingDays: z
    .array(z.enum(WEEKDAYS))
    .min(1, 'Select at least one working day')
    .transform((d) => [...new Set(d)]),
});
export const createShiftSchema = shiftBase.refine(timeRange, timeRangeIssue);
export type CreateShiftInput = z.infer<typeof createShiftSchema>;
export const updateShiftSchema = shiftBase.omit({ campusId: true }).partial();
export type UpdateShiftInput = z.infer<typeof updateShiftSchema>;

const periodBase = z.object({
  shiftId: idSchema,
  name: requiredText('Period name', 50),
  kind: z.enum(PERIOD_KINDS).default('LESSON'),
  startTime: timeSchema,
  endTime: timeSchema,
  sortOrder,
});
export const createPeriodSchema = periodBase.refine(timeRange, timeRangeIssue);
export type CreatePeriodInput = z.infer<typeof createPeriodSchema>;
export const updatePeriodSchema = periodBase.omit({ shiftId: true }).partial();
export type UpdatePeriodInput = z.infer<typeof updatePeriodSchema>;

// ── Rooms (campus-scoped) ────────────────────────────────────────────────────
const roomBase = z.object({
  campusId: idSchema,
  name: requiredText('Room name', 50),
  code: codeSchema,
  categoryId: idSchema.nullish().transform((v) => v ?? null),
  capacity: z.coerce.number().int().min(1).max(2000).default(40),
  building: optionalText(100),
  floor: optionalText(20),
  isLab: z.boolean().default(false),
});
export const createRoomSchema = roomBase;
export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export const updateRoomSchema = roomBase.omit({ campusId: true }).partial();
export type UpdateRoomInput = z.infer<typeof updateRoomSchema>;

// ── Grading scales ───────────────────────────────────────────────────────────
export const gradeBandSchema = z
  .object({
    grade: requiredText('Grade', 10),
    minPercent: z.coerce.number().min(0).max(100),
    maxPercent: z.coerce.number().min(0).max(100),
    gradePoint: z.coerce
      .number()
      .min(0)
      .max(10)
      .nullish()
      .transform((v) => v ?? null),
    remark: optionalText(100),
    isPassing: z.boolean().default(true),
  })
  .refine((b) => b.minPercent <= b.maxPercent, {
    message: 'Minimum must not exceed maximum',
    path: ['maxPercent'],
  });
export type GradeBandInput = z.infer<typeof gradeBandSchema>;

/** Bands must not overlap; reported as an issue on the offending band. */
function validateBands(bands: GradeBandInput[], ctx: z.RefinementCtx) {
  const sorted = bands.map((b, i) => ({ ...b, i })).sort((a, b) => a.minPercent - b.minPercent);
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1]!;
    const cur = sorted[k]!;
    if (cur.minPercent <= prev.maxPercent) {
      ctx.addIssue({
        code: 'custom',
        message: `Grade ${cur.grade} overlaps with ${prev.grade}`,
        path: ['bands', cur.i, 'minPercent'],
      });
    }
  }
  const grades = bands.map((b) => b.grade.toUpperCase());
  if (new Set(grades).size !== grades.length) {
    ctx.addIssue({ code: 'custom', message: 'Grade names must be unique', path: ['bands'] });
  }
}

const gradingScaleBase = z.object({
  name: requiredText('Scale name', 80),
  description: optionalText(300),
  passingPercent: z.coerce.number().min(0).max(100).default(40),
  isDefault: z.boolean().default(false),
  bands: z.array(gradeBandSchema).min(1, 'Add at least one grade band').max(30),
});
export const createGradingScaleSchema = gradingScaleBase.superRefine((v, ctx) =>
  validateBands(v.bands, ctx),
);
export type CreateGradingScaleInput = z.infer<typeof createGradingScaleSchema>;
export const updateGradingScaleSchema = gradingScaleBase.partial().superRefine((v, ctx) => {
  if (v.bands) validateBands(v.bands, ctx);
});
export type UpdateGradingScaleInput = z.infer<typeof updateGradingScaleSchema>;

// ── Generic lookups ──────────────────────────────────────────────────────────
export const lookupTypeSchema = z.enum(LOOKUP_TYPES);

const lookupBase = z.object({
  type: lookupTypeSchema,
  code: codeSchema,
  label: requiredText('Label', 100),
  description: optionalText(300),
  sortOrder,
});
export const createLookupSchema = lookupBase;
export type CreateLookupInput = z.infer<typeof createLookupSchema>;
export const updateLookupSchema = lookupBase.omit({ type: true }).partial();
export type UpdateLookupInput = z.infer<typeof updateLookupSchema>;

export const lookupListQuerySchema = listQuerySchema.extend({ type: lookupTypeSchema.optional() });
export type LookupListQuery = z.infer<typeof lookupListQuerySchema>;

export const campusListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional() });
export type CampusListQuery = z.infer<typeof campusListQuerySchema>;

export const sectionListQuerySchema = campusListQuerySchema.extend({
  classId: idSchema.optional(),
});
export type SectionListQuery = z.infer<typeof sectionListQuerySchema>;

export const academicSessionListQuerySchema = listQuerySchema.extend({
  academicYearId: idSchema.optional(),
});
export type AcademicSessionListQuery = z.infer<typeof academicSessionListQuerySchema>;

export const periodListQuerySchema = listQuerySchema.extend({ shiftId: idSchema.optional() });
export type PeriodListQuery = z.infer<typeof periodListQuerySchema>;

// ── School settings ──────────────────────────────────────────────────────────
export const schoolSettingsSchema = z.object({
  workingDays: z
    .array(z.enum(WEEKDAYS))
    .min(1, 'Select at least one working day')
    .transform((d) => [...new Set(d)]),
  dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).default('DD/MM/YYYY'),
  lowAttendanceThreshold: z.coerce.number().min(0).max(100).default(75),
  lateArrivalGraceMinutes: z.coerce.number().int().min(0).max(120).default(10),
  admissionNumberPrefix: z.string().trim().max(10).default('ADM'),
  employeeNumberPrefix: z.string().trim().max(10).default('EMP'),
  aiInsightsEnabled: z.boolean().default(false),
});
export type SchoolSettingsInput = z.infer<typeof schoolSettingsSchema>;
export const updateSchoolSettingsSchema = schoolSettingsSchema.partial();
export type UpdateSchoolSettingsInput = z.infer<typeof updateSchoolSettingsSchema>;
