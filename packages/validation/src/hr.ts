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
export const leaveTypeSchema = z.object({
  name: requiredText('Name', 80),
  code: codeSchema,
  description: optionalText(300),
  daysPerYear: z.coerce.number().int('Use whole days').min(0).max(365),
  isPaid: z.boolean().default(true),
});
export type LeaveTypeInput = z.infer<typeof leaveTypeSchema>;
export const updateLeaveTypeSchema = leaveTypeSchema.partial().extend({ isActive: z.boolean().optional() });
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;

export const leaveRequestSchema = z
  .object({
    /** Omit to apply for yourself (the employee linked to your account). */
    employeeId: optionalId,
    leaveTypeId: idSchema,
    startDate: dateSchema,
    endDate: dateSchema,
    reason: reason('Reason'),
  })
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

// ── Pay components & salaries ────────────────────────────────────────────────
export const payComponentSchema = z.object({
  name: requiredText('Name', 80),
  code: codeSchema,
  type: z.enum(PAY_COMPONENT_TYPES),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});
export type PayComponentInput = z.infer<typeof payComponentSchema>;
export const updatePayComponentSchema = payComponentSchema.partial().extend({ isActive: z.boolean().optional() });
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
