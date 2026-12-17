import { z } from 'zod';
import {
  APPLICATION_STATUSES,
  ATTENDANCE_STATUSES,
  CORRECTION_STATUSES,
  ENQUIRY_STATUSES,
  GENDERS,
  GUARDIAN_RELATIONSHIPS,
  STUDENT_STATUSES,
} from '@school/shared';
import {
  EMPTY_ADDRESS,
  addressSchema,
  dateSchema,
  idSchema,
  listQuerySchema,
  optionalEmailSchema,
  optionalText,
  phoneSchema,
  requiredText,
} from './common.js';

const requiredPhone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{6,20}$/, 'Enter a valid phone number');

const today = () => new Date().toISOString().slice(0, 10);
/** Latest calendar date anywhere on Earth (UTC+14); the API re-checks against the school's timezone. */
const latestToday = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);

export const previousSchoolSchema = z
  .object({
    name: optionalText(150),
    lastClass: optionalText(50),
    yearCompleted: z.coerce.number().int().min(1950).max(2100).nullish().transform((v) => v ?? null),
    reasonForLeaving: optionalText(300),
  })
  .nullish()
  .transform((v) => v ?? null);

/** Optional roll number; empty form inputs ("") mean "assign the next free number". */
const optionalRollNumber = z
  .preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).max(9999).nullish())
  .transform((v) => v ?? null);

// ── Guardians ────────────────────────────────────────────────────────────────
export const guardianSchema = z.object({
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  phone: requiredPhone,
  alternatePhone: phoneSchema,
  email: optionalEmailSchema,
  nationalId: optionalText(40),
  occupation: optionalText(100),
  address: addressSchema.default(EMPTY_ADDRESS),
});
export type GuardianInput = z.infer<typeof guardianSchema>;
export const updateGuardianSchema = guardianSchema.partial();
export type UpdateGuardianInput = z.infer<typeof updateGuardianSchema>;

export const guardianLinkSchema = z.object({
  relationship: z.enum(GUARDIAN_RELATIONSHIPS),
  isPrimary: z.boolean().default(false),
  isEmergencyContact: z.boolean().default(true),
  canPickUp: z.boolean().default(true),
  receivesCommunication: z.boolean().default(true),
});
export type GuardianLinkInput = z.infer<typeof guardianLinkSchema>;

/** Link an existing guardian (guardianId) or create a new one (guardian). */
export const addStudentGuardianSchema = guardianLinkSchema
  .extend({ guardianId: idSchema.optional(), guardian: guardianSchema.optional() })
  .refine((v) => !!v.guardianId !== !!v.guardian, {
    message: 'Choose an existing guardian or enter a new one',
    path: ['guardianId'],
  });
export type AddStudentGuardianInput = z.infer<typeof addStudentGuardianSchema>;

// ── Students ─────────────────────────────────────────────────────────────────
const studentProfile = {
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  gender: z.enum(GENDERS),
  dateOfBirth: dateSchema.refine((d) => d < today(), 'Date of birth must be in the past'),
  nationalId: optionalText(40),
  nationality: optionalText(60),
  religion: optionalText(60),
  email: optionalEmailSchema,
  phone: phoneSchema,
  address: addressSchema.default(EMPTY_ADDRESS),
  admissionCategoryId: idSchema.nullish().transform((v) => v ?? null),
  previousSchool: previousSchoolSchema,
};

/** Direct registration (admin path); admissions use the application workflow instead. */
export const createStudentSchema = z
  .object({
    ...studentProfile,
    admissionDate: dateSchema.default(today),
    sectionId: idSchema,
    rollNumber: optionalRollNumber,
    guardians: z
      .array(guardianLinkSchema.extend({ guardian: guardianSchema }))
      .min(1, 'Add at least one guardian')
      .max(6),
  })
  .refine((v) => v.dateOfBirth < v.admissionDate, {
    message: 'Admission date must be after the date of birth',
    path: ['admissionDate'],
  })
  .refine((v) => v.guardians.filter((g) => g.isPrimary).length <= 1, {
    message: 'Only one guardian can be primary',
    path: ['guardians'],
  });
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = z.object(studentProfile).partial();
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

export const studentMedicalSchema = z.object({
  bloodGroup: z
    .enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
    .nullish()
    .transform((v) => v ?? null),
  allergies: optionalText(500),
  conditions: optionalText(500),
  medications: optionalText(500),
  doctorName: optionalText(120),
  doctorPhone: phoneSchema,
  notes: optionalText(1000),
});
export type StudentMedicalInput = z.infer<typeof studentMedicalSchema>;

export const studentListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  gender: z.enum(GENDERS).optional(),
});
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;

// ── Enrollment lifecycle ─────────────────────────────────────────────────────
export const promoteStudentsSchema = z.object({
  fromSectionId: idSchema,
  toAcademicYearId: idSchema,
  toSectionId: idSchema,
  studentIds: z.array(idSchema).min(1, 'Select at least one student').max(500),
  effectiveDate: dateSchema,
  /** REPEATED keeps the student in the same class level for the new year. */
  outcome: z.enum(['PROMOTED', 'REPEATED']).default('PROMOTED'),
});
export type PromoteStudentsInput = z.infer<typeof promoteStudentsSchema>;

export const transferStudentSchema = z.object({
  toSectionId: idSchema,
  effectiveDate: dateSchema,
  reason: requiredText('Reason', 300),
});
export type TransferStudentInput = z.infer<typeof transferStudentSchema>;

export const withdrawStudentSchema = z.object({
  effectiveDate: dateSchema,
  reason: requiredText('Reason', 300),
  status: z.enum(['WITHDRAWN', 'GRADUATED', 'TRANSFERRED_OUT']).default('WITHDRAWN'),
});
export type WithdrawStudentInput = z.infer<typeof withdrawStudentSchema>;

export const setStudentStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  reason: requiredText('Reason', 300),
});
export type SetStudentStatusInput = z.infer<typeof setStudentStatusSchema>;

// ── Admissions ───────────────────────────────────────────────────────────────
export const enquirySchema = z.object({
  campusId: idSchema,
  classId: idSchema.nullish().transform((v) => v ?? null),
  studentName: requiredText('Student name', 160),
  guardianName: requiredText('Guardian name', 160),
  phone: requiredPhone,
  email: optionalEmailSchema,
  source: optionalText(60),
  followUpDate: dateSchema.nullish().transform((v) => v ?? null),
  notes: optionalText(1000),
});
export type EnquiryInput = z.infer<typeof enquirySchema>;
export const updateEnquirySchema = enquirySchema
  .omit({ campusId: true })
  .partial()
  .extend({ status: z.enum(ENQUIRY_STATUSES).optional() });
export type UpdateEnquiryInput = z.infer<typeof updateEnquirySchema>;

export const enquiryListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  status: z.enum(ENQUIRY_STATUSES).optional(),
});
export type EnquiryListQuery = z.infer<typeof enquiryListQuerySchema>;

export const applicationGuardianSchema = guardianSchema.extend({
  relationship: z.enum(GUARDIAN_RELATIONSHIPS),
});

export const applicationSchema = z.object({
  campusId: idSchema,
  academicYearId: idSchema,
  classId: idSchema,
  enquiryId: idSchema.nullish().transform((v) => v ?? null),
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  gender: z.enum(GENDERS),
  dateOfBirth: dateSchema.refine((d) => d < today(), 'Date of birth must be in the past'),
  admissionCategoryId: idSchema.nullish().transform((v) => v ?? null),
  previousSchool: previousSchoolSchema,
  address: addressSchema.default(EMPTY_ADDRESS),
  guardian: applicationGuardianSchema,
  notes: optionalText(1000),
});
export type ApplicationInput = z.infer<typeof applicationSchema>;
export const updateApplicationSchema = applicationSchema
  .omit({ campusId: true, enquiryId: true })
  .partial();
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

export const applicationDecisionSchema = z
  .object({
    status: z.enum(['UNDER_REVIEW', 'APPROVED', 'WAITLISTED', 'REJECTED', 'WITHDRAWN']),
    reason: optionalText(500),
  })
  .refine((v) => v.status !== 'REJECTED' || !!v.reason, {
    message: 'Give a reason for the rejection',
    path: ['reason'],
  });
export type ApplicationDecisionInput = z.infer<typeof applicationDecisionSchema>;

export const admitApplicationSchema = z.object({
  sectionId: idSchema,
  admissionDate: dateSchema,
  rollNumber: optionalRollNumber,
});
export type AdmitApplicationInput = z.infer<typeof admitApplicationSchema>;

export const applicationListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  academicYearId: idSchema.optional(),
  classId: idSchema.optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
});
export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;

// ── Attendance ───────────────────────────────────────────────────────────────
export const markAttendanceSchema = z.object({
  date: dateSchema.refine((d) => d <= latestToday(), 'Attendance cannot be marked for a future date'),
  records: z
    .array(
      z.object({
        studentId: idSchema,
        status: z.enum(ATTENDANCE_STATUSES),
        remarks: optionalText(300),
      }),
    )
    .min(1, 'Mark at least one student')
    .max(200)
    .refine((r) => new Set(r.map((x) => x.studentId)).size === r.length, 'A student appears more than once'),
});
export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;

export const attendanceDayQuerySchema = z.object({ date: dateSchema });
export type AttendanceDayQuery = z.infer<typeof attendanceDayQuerySchema>;

export const attendanceRangeQuerySchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine((v) => v.from <= v.to, { message: 'Start date must be before end date', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, {
    message: 'Choose a range of at most one year',
    path: ['to'],
  });
export type AttendanceRangeQuery = z.infer<typeof attendanceRangeQuerySchema>;

export const attendanceDefaultersQuerySchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    campusId: idSchema.optional(),
    classId: idSchema.optional(),
    sectionId: idSchema.optional(),
    /** Defaults to the organization's low-attendance threshold. */
    threshold: z.coerce.number().min(0).max(100).optional(),
  })
  .refine((v) => v.from <= v.to, { message: 'Start date must be before end date', path: ['to'] });
export type AttendanceDefaultersQuery = z.infer<typeof attendanceDefaultersQuerySchema>;

export const correctionRequestSchema = z.object({
  attendanceId: idSchema,
  requestedStatus: z.enum(ATTENDANCE_STATUSES),
  reason: requiredText('Reason', 500),
});
export type CorrectionRequestInput = z.infer<typeof correctionRequestSchema>;

export const correctionDecisionSchema = z.object({
  approve: z.boolean(),
  note: optionalText(500),
});
export type CorrectionDecisionInput = z.infer<typeof correctionDecisionSchema>;

export const correctionListQuerySchema = listQuerySchema.extend({
  status: z.enum(CORRECTION_STATUSES).optional(),
});
export type CorrectionListQuery = z.infer<typeof correctionListQuerySchema>;

// ── Academics ────────────────────────────────────────────────────────────────
export const classSubjectSchema = z.object({
  classId: idSchema,
  subjectId: idSchema,
  periodsPerWeek: z.coerce.number().int().min(0).max(60).default(5),
  isOptional: z.boolean().default(false),
});
export type ClassSubjectInput = z.infer<typeof classSubjectSchema>;
export const updateClassSubjectSchema = classSubjectSchema.pick({ periodsPerWeek: true, isOptional: true }).partial();
export type UpdateClassSubjectInput = z.infer<typeof updateClassSubjectSchema>;

export const teachingAssignmentSchema = z.object({
  academicYearId: idSchema,
  sectionId: idSchema,
  subjectId: idSchema.nullish().transform((v) => v ?? null),
  teacherId: idSchema,
  isClassTeacher: z.boolean().default(false),
});
export type TeachingAssignmentInput = z.infer<typeof teachingAssignmentSchema>;

export const academicsListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
  academicYearId: idSchema.optional(),
  teacherId: idSchema.optional(),
});
export type AcademicsListQuery = z.infer<typeof academicsListQuerySchema>;

// ── Imports ──────────────────────────────────────────────────────────────────
/** One CSV row after column mapping (all strings, validated server-side row by row). */
export const studentImportRowSchema = z.object({
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  gender: z
    .string()
    .trim()
    .transform((g) => g.toUpperCase())
    .pipe(z.enum(GENDERS, { message: 'Gender must be Male, Female or Other' })),
  dateOfBirth: dateSchema,
  className: requiredText('Class', 50),
  sectionName: requiredText('Section', 30),
  admissionNumber: optionalText(30),
  admissionDate: dateSchema.nullish().transform((v) => v ?? null),
  rollNumber: optionalRollNumber,
  guardianFirstName: requiredText('Guardian first name', 80),
  guardianLastName: requiredText('Guardian last name', 80),
  guardianPhone: requiredPhone,
  guardianEmail: optionalEmailSchema,
  guardianRelationship: z
    .string()
    .trim()
    .transform((g) => g.toUpperCase())
    .pipe(z.enum(GUARDIAN_RELATIONSHIPS, { message: 'Unknown guardian relationship' })),
  email: optionalEmailSchema,
  phone: phoneSchema,
  city: optionalText(100),
});
export type StudentImportRow = z.infer<typeof studentImportRowSchema>;

export const STUDENT_IMPORT_FIELDS = Object.keys(studentImportRowSchema.shape) as (keyof StudentImportRow)[];

export const studentImportSchema = z.object({
  campusId: idSchema,
  fileName: z.string().trim().min(1).max(255),
  rows: z.array(z.record(z.string(), z.unknown())).min(1, 'The file has no rows').max(2000, 'Import at most 2,000 rows at a time'),
  /** When true, validate only and report errors without saving. */
  dryRun: z.boolean().default(true),
});
export type StudentImportInput = z.infer<typeof studentImportSchema>;
