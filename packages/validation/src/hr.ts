import { z } from 'zod';
import {
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPES,
  GENDERS,
  LEAVE_STATUSES,
  LEFT_STATUSES,
  PAY_COMPONENT_TYPES,
  type PAYMENT_METHODS,
  PAYROLL_STATUSES,
  STAFF_ATTENDANCE_STATUSES,
  STAFF_LOAN_STATUSES,
  MAX_DEVICE_PUSH_PUNCHES,
  MAX_PUNCH_IMPORT_ROWS,
  parsePunchTimestamp,
  taxSlabsProblem,
} from '@school/shared';
import { codeSchema, dateSchema, idSchema, listQuerySchema, optionalEmailSchema, optionalText, phoneSchema, requiredText, timeSchema } from './common.js';
import { moneySchema, periodSchema } from './finance.js';

const optionalId = idSchema.nullish().transform((v) => v ?? null);
const optionalDate = z
  .union([dateSchema, z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null));
const optionalTime = z
  .union([timeSchema, z.literal('')])
  .nullish()
  .transform((v) => (v ? v : null));
const reason = (label: string) => requiredText(label, 500).refine((v) => v.length >= 5, `${label} must be at least 5 characters`);
const positiveMoney = moneySchema.refine((v) => v > 0, 'Amount must be more than zero');

// ── Employees ────────────────────────────────────────────────────────────────
const employeeFields = {
  campusId: idSchema,
  firstName: requiredText('First name', 80),
  lastName: requiredText('Last name', 80),
  gender: z.enum(GENDERS),
  dateOfBirth: optionalDate,
  nationalId: optionalText(40),
  email: optionalEmailSchema,
  phone: phoneSchema,
  address: optionalText(300),
  qualification: optionalText(200),
  departmentId: optionalId,
  designationId: optionalId,
  employmentType: z.enum(EMPLOYMENT_TYPES).default('PERMANENT'),
  joinDate: dateSchema,
  /** Optional link to the employee's sign-in account (needed for self-service leave). */
  userId: optionalId,
  emergencyContactName: optionalText(120),
  emergencyContactPhone: phoneSchema,
};
export const employeeSchema = z.object(employeeFields);
export type EmployeeInput = z.infer<typeof employeeSchema>;
export const updateEmployeeSchema = z.object(employeeFields).partial();
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

export const employeeStatusSchema = z
  .object({
    status: z.enum(EMPLOYEE_STATUSES),
    leftOn: optionalDate,
    reason: optionalText(500),
  })
  .superRefine((v, ctx) => {
    if (!LEFT_STATUSES.includes(v.status)) return;
    if (!v.leftOn) ctx.addIssue({ code: 'custom', path: ['leftOn'], message: 'Enter the last working day' });
    if (!v.reason || v.reason.length < 5) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Give a reason of at least 5 characters' });
  });
export type EmployeeStatusInput = z.infer<typeof employeeStatusSchema>;

export const employeeListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  departmentId: idSchema.optional(),
  designationId: idSchema.optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
});
export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;

// ── Staff attendance ─────────────────────────────────────────────────────────
export const staffAttendanceRecordSchema = z.object({
  employeeId: idSchema,
  status: z.enum(STAFF_ATTENDANCE_STATUSES),
  checkIn: optionalTime,
  checkOut: optionalTime,
  note: optionalText(200),
});
export const markStaffAttendanceSchema = z
  .object({
    campusId: idSchema,
    date: dateSchema,
    records: z.array(staffAttendanceRecordSchema).min(1, 'Mark at least one employee').max(1000),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.records.forEach((r, i) => {
      if (seen.has(r.employeeId)) ctx.addIssue({ code: 'custom', path: ['records', i, 'employeeId'], message: 'Each employee can be marked once' });
      seen.add(r.employeeId);
      if (r.checkIn && r.checkOut && r.checkOut < r.checkIn) ctx.addIssue({ code: 'custom', path: ['records', i, 'checkOut'], message: 'Check-out must be after check-in' });
    });
  });
export type MarkStaffAttendanceInput = z.infer<typeof markStaffAttendanceSchema>;

export const staffRegisterQuerySchema = z.object({ campusId: idSchema, date: dateSchema });
export type StaffRegisterQuery = z.infer<typeof staffRegisterQuerySchema>;
export const staffAttendanceReportQuerySchema = z.object({ campusId: idSchema.optional(), period: periodSchema });
export type StaffAttendanceReportQuery = z.infer<typeof staffAttendanceReportQuerySchema>;

// ── Leave ────────────────────────────────────────────────────────────────────
const leaveTypeFields = z.object({
  name: requiredText('Name', 80),
  code: codeSchema,
  description: optionalText(300),
  daysPerYear: z.coerce.number().int('Use whole days').min(0).max(365),
  isPaid: z.boolean().default(true),
  /** Unused days that may move into the next year; 0 = none. */
  carryForwardDays: z.coerce.number().int('Use whole days').min(0).max(365).default(0),
  /** Unused days of this paid type may be paid out (encashed). Off by default. */
  allowsEncashment: z.boolean().default(false),
  /** Most days that may be encashed per employee in a year; empty = up to the balance. */
  maxEncashDays: z.coerce.number().int('Use whole days').min(1, 'Use at least 1 day').max(365).nullish().transform((v) => v ?? null),
});
/** Encashment needs a paid type with a yearly allowance, and its limit stays within that allowance. */
export function leaveTypeProblem(v: { daysPerYear: number; isPaid: boolean; carryForwardDays: number; allowsEncashment: boolean; maxEncashDays: number | null }): { path: string; message: string } | null {
  if (v.carryForwardDays > v.daysPerYear) return { path: 'carryForwardDays', message: 'Carry forward at most the days allowed per year' };
  if (v.allowsEncashment && (!v.isPaid || v.daysPerYear === 0)) return { path: 'allowsEncashment', message: 'Only paid leave with a yearly allowance can be encashed' };
  if (v.maxEncashDays !== null && v.maxEncashDays > v.daysPerYear) return { path: 'maxEncashDays', message: 'Encash at most the days allowed per year' };
  return null;
}
export const leaveTypeSchema = leaveTypeFields.superRefine((v, ctx) => {
  const problem = leaveTypeProblem(v);
  if (problem) ctx.addIssue({ code: 'custom', path: [problem.path], message: problem.message });
});
export type LeaveTypeInput = z.infer<typeof leaveTypeSchema>;
export const updateLeaveTypeSchema = leaveTypeFields.partial().extend({
  isPaid: z.boolean().optional(),
  carryForwardDays: z.coerce.number().int('Use whole days').min(0).max(365).optional(),
  allowsEncashment: z.boolean().optional(),
  maxEncashDays: z.coerce.number().int('Use whole days').min(1, 'Use at least 1 day').max(365).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;

export const leaveRequestSchema = z
  .object({
    /** Omit to apply for yourself (the employee linked to your account). */
    employeeId: optionalId,
    leaveTypeId: idSchema,
    startDate: dateSchema,
    endDate: dateSchema,
    isHalfDay: z.boolean().default(false),
    reason: reason('Reason'),
  })
  .refine((v) => !v.isHalfDay || v.startDate === v.endDate, { path: ['endDate'], message: 'A half day covers one date' })
  .refine((v) => v.endDate >= v.startDate, { path: ['endDate'], message: 'The last day must be on or after the first day' });
export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;

export const leaveDecisionSchema = z
  .object({ decision: z.enum(['APPROVED', 'REJECTED']), note: optionalText(500) })
  .refine((v) => v.decision === 'APPROVED' || (v.note?.length ?? 0) >= 5, { path: ['note'], message: 'Give a reason of at least 5 characters' });
export type LeaveDecisionInput = z.infer<typeof leaveDecisionSchema>;
export const cancelLeaveSchema = z.object({ reason: reason('Reason') });
export type CancelLeaveInput = z.infer<typeof cancelLeaveSchema>;

export const leaveListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  employeeId: idSchema.optional(),
  leaveTypeId: idSchema.optional(),
  status: z.enum(LEAVE_STATUSES).optional(),
  mine: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type LeaveListQuery = z.infer<typeof leaveListQuerySchema>;
export const leaveBalanceQuerySchema = z.object({ employeeId: idSchema.optional(), year: z.coerce.number().int().min(2000).max(2100).optional() });
export type LeaveBalanceQuery = z.infer<typeof leaveBalanceQuerySchema>;

/** HR asks to pay out unused days of this year's balance; someone else approves it. */
export const leaveEncashmentSchema = z.object({
  employeeId: idSchema,
  leaveTypeId: idSchema,
  days: z.coerce.number().min(0.5, 'Encash at least half a day').max(365).multipleOf(0.5, 'Use whole or half days'),
  reason: reason('Reason'),
});
export type LeaveEncashmentInput = z.infer<typeof leaveEncashmentSchema>;
export const leaveEncashmentListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  employeeId: idSchema.optional(),
  leaveTypeId: idSchema.optional(),
  status: z.enum(LEAVE_STATUSES).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  mine: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type LeaveEncashmentListQuery = z.infer<typeof leaveEncashmentListQuerySchema>;

// ── Pay components & salaries ────────────────────────────────────────────────
const payComponentFields = z.object({
  name: requiredText('Name', 80),
  code: codeSchema,
  type: z.enum(PAY_COMPONENT_TYPES),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  /** Allowances: counts towards income tax. */
  isTaxable: z.boolean().default(true),
  /** Deductions: a fixed income tax, replaced by the tax table when one covers the month. */
  isIncomeTax: z.boolean().default(false),
});
export const payComponentSchema = payComponentFields.refine((v) => !v.isIncomeTax || v.type === 'DEDUCTION', { path: ['isIncomeTax'], message: 'Only a deduction can be income tax' });
export type PayComponentInput = z.infer<typeof payComponentSchema>;
export const updatePayComponentSchema = payComponentFields
  .partial()
  .extend({ sortOrder: z.coerce.number().int().min(0).max(999).optional(), isTaxable: z.boolean().optional(), isIncomeTax: z.boolean().optional(), isActive: z.boolean().optional() });
export type UpdatePayComponentInput = z.infer<typeof updatePayComponentSchema>;

export const SALARY_PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'CHEQUE'] as const satisfies readonly (typeof PAYMENT_METHODS)[number][];
export const salarySchema = z
  .object({
    effectiveFrom: dateSchema,
    basicSalary: positiveMoney,
    items: z.array(z.object({ componentId: idSchema, amount: positiveMoney })).max(30),
    paymentMethod: z.enum(SALARY_PAYMENT_METHODS).default('BANK_TRANSFER'),
    bankName: optionalText(80),
    accountTitle: optionalText(120),
    accountNumber: optionalText(40),
    note: optionalText(300),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.items.forEach((i, idx) => {
      if (seen.has(i.componentId)) ctx.addIssue({ code: 'custom', path: ['items', idx, 'componentId'], message: 'Each component can be listed once' });
      seen.add(i.componentId);
    });
    if (v.paymentMethod === 'BANK_TRANSFER' && !v.accountNumber) ctx.addIssue({ code: 'custom', path: ['accountNumber'], message: 'Enter the bank account number' });
  });
export type SalaryInput = z.infer<typeof salarySchema>;

// ── Payroll ──────────────────────────────────────────────────────────────────
export const payrollRunSchema = z.object({ campusId: idSchema, period: periodSchema, note: optionalText(300) });
export type PayrollRunInput = z.infer<typeof payrollRunSchema>;
export const payrollPaySchema = z
  .object({ paidOn: dateSchema, method: z.enum(SALARY_PAYMENT_METHODS), reference: optionalText(80) })
  .refine((v) => v.method === 'CASH' || (v.reference ?? '').length > 0, { path: ['reference'], message: 'Enter the bank or cheque reference' });
export type PayrollPayInput = z.infer<typeof payrollPaySchema>;
export const payrollReverseSchema = z.object({ reason: reason('Reason') });
export type PayrollReverseInput = z.infer<typeof payrollReverseSchema>;
export const payrollListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  period: periodSchema.optional(),
  status: z.enum(PAYROLL_STATUSES).optional(),
});
export type PayrollListQuery = z.infer<typeof payrollListQuerySchema>;
export const payslipListQuerySchema = listQuerySchema.extend({ employeeId: idSchema.optional(), runId: idSchema.optional() });
export type PayslipListQuery = z.infer<typeof payslipListQuerySchema>;

// ── Overtime, loans, income tax and exports ──────────────────────────────────
export const payrollSettingsSchema = z.object({
  hoursPerDay: z.coerce.number().min(1, 'Use at least 1 hour').max(24, 'Use at most 24 hours').multipleOf(0.25, 'Use quarter hours'),
  overtimeMultiplier: z.coerce.number().min(1, 'Use at least 1').max(5, 'Use at most 5').multipleOf(0.01, 'Use at most two decimals'),
});
export type PayrollSettingsInput = z.infer<typeof payrollSettingsSchema>;

export const overtimeSchema = z.object({
  employeeId: idSchema,
  date: dateSchema,
  hours: z.coerce.number().min(0.25, 'Use at least a quarter hour').max(16, 'Use at most 16 hours').multipleOf(0.25, 'Use quarter hours'),
  reason: requiredText('Reason', 300),
});
export type OvertimeInput = z.infer<typeof overtimeSchema>;
export const overtimeListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), employeeId: idSchema.optional(), period: periodSchema.optional(), status: z.enum(LEAVE_STATUSES).optional() });
export type OvertimeListQuery = z.infer<typeof overtimeListQuerySchema>;

export const staffLoanSchema = z
  .object({ employeeId: idSchema, amount: positiveMoney, installment: positiveMoney, firstPeriod: periodSchema, reason: reason('Reason') })
  .refine((v) => v.installment <= v.amount, { path: ['installment'], message: 'The monthly deduction cannot be more than the loan' });
export type StaffLoanInput = z.infer<typeof staffLoanSchema>;
export const staffLoanListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), employeeId: idSchema.optional(), status: z.enum(STAFF_LOAN_STATUSES).optional() });
export type StaffLoanListQuery = z.infer<typeof staffLoanListQuerySchema>;
/** Paying a loan out uses the same details as paying salaries; so does money paid back directly, plus its amount. */
export const loanRepaymentSchema = z
  .object({ amount: positiveMoney, paidOn: dateSchema, method: z.enum(SALARY_PAYMENT_METHODS), reference: optionalText(80) })
  .refine((v) => v.method === 'CASH' || (v.reference ?? '').length > 0, { path: ['reference'], message: 'Enter the bank or cheque reference' });
export type LoanRepaymentInput = z.infer<typeof loanRepaymentSchema>;

export const taxTableSchema = z
  .object({
    name: requiredText('Name', 80),
    startDate: dateSchema,
    endDate: dateSchema,
    slabs: z.array(z.object({ from: moneySchema, rate: z.coerce.number().min(0).max(100).multipleOf(0.01, 'Use at most two decimals') })).max(20),
  })
  .superRefine((v, ctx) => {
    if (v.endDate <= v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The end date must be after the start date' });
    const problem = taxSlabsProblem(v.slabs);
    if (problem) ctx.addIssue({ code: 'custom', path: ['slabs'], message: problem });
  });
export type TaxTableInput = z.infer<typeof taxTableSchema>;

export const payrollExportSchema = z.object({ kind: z.enum(['BANK', 'REGISTER']) });
export type PayrollExportInput = z.infer<typeof payrollExportSchema>;

// ── One-off bonuses ──────────────────────────────────────────────────────────
export const payrollBonusSchema = z.object({
  employeeId: idSchema,
  period: periodSchema,
  amount: positiveMoney,
  reason: requiredText('Reason', 120).refine((v) => v.length >= 3, 'Reason must be at least 3 characters'),
  /** Taxed on top of the month's regular pay, like overtime. */
  isTaxable: z.boolean().default(true),
});
export type PayrollBonusInput = z.infer<typeof payrollBonusSchema>;
export const payrollBonusListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), employeeId: idSchema.optional(), period: periodSchema.optional() });
export type PayrollBonusListQuery = z.infer<typeof payrollBonusListQuerySchema>;

// ── Attendance devices and punches ───────────────────────────────────────────
/** When staff are due at a campus: the first punch up to start time + grace is on time, later is late. */
export const staffClockSettingsSchema = z.object({
  campusId: idSchema,
  startTime: timeSchema,
  graceMinutes: z.coerce.number().int('Use whole minutes').min(0).max(240, 'Use at most 240 minutes'),
});
export type StaffClockSettingsInput = z.infer<typeof staffClockSettingsSchema>;
export const staffClockQuerySchema = z.object({ campusId: idSchema });
export type StaffClockQuery = z.infer<typeof staffClockQuerySchema>;

export const attendanceDeviceSchema = z.object({ campusId: idSchema, name: requiredText('Name', 80), location: optionalText(120) });
export type AttendanceDeviceInput = z.infer<typeof attendanceDeviceSchema>;
export const attendanceDeviceListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional() });
export type AttendanceDeviceListQuery = z.infer<typeof attendanceDeviceListQuerySchema>;

const punchTimestamp = z
  .string()
  .trim()
  .min(1, 'Timestamp is required')
  .max(40, 'Timestamp must be at most 40 characters')
  .refine((v) => parsePunchTimestamp(v) !== null, 'Use a timestamp like 2026-12-21 08:05:13');
/** One punch: the employee number enrolled on the device and when they punched. */
export const punchRowSchema = z.object({ employeeNumber: requiredText('Employee number', 30), timestamp: punchTimestamp });
export type PunchRow = z.infer<typeof punchRowSchema>;
export const punchImportSchema = z.object({
  campusId: idSchema,
  fileName: z.string().trim().min(1).max(255),
  rows: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, 'The file has no rows')
    .max(MAX_PUNCH_IMPORT_ROWS, `Import at most ${MAX_PUNCH_IMPORT_ROWS.toLocaleString('en-US')} rows at a time`),
  /** When true, validate only and report errors without saving. */
  dryRun: z.boolean().default(true),
});
export type PunchImportInput = z.infer<typeof punchImportSchema>;
/** What a device sends: its token goes in the Authorization header, never in the body. */
export const devicePunchesSchema = z.object({
  punches: z.array(punchRowSchema).min(1, 'Send at least one punch').max(MAX_DEVICE_PUSH_PUNCHES, `Send at most ${MAX_DEVICE_PUSH_PUNCHES} punches at a time`),
});
export type DevicePunchesInput = z.infer<typeof devicePunchesSchema>;
export const punchListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), employeeId: idSchema.optional(), deviceId: idSchema.optional(), date: dateSchema.optional() });
export type PunchListQuery = z.infer<typeof punchListQuerySchema>;
