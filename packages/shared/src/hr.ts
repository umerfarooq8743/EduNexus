// Human resources (Phase E): employees, staff attendance, leave and payroll.
// Payroll arithmetic is done in integer cents, like the fee module.
import { WEEKDAYS, type Weekday } from './enums.js';
import { fromCents, toCents } from './finance.js';

export const EMPLOYMENT_TYPES = ['PERMANENT', 'CONTRACT', 'PART_TIME', 'VISITING'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  PERMANENT: 'Permanent',
  CONTRACT: 'Contract',
  PART_TIME: 'Part-time',
  VISITING: 'Visiting',
};

export const EMPLOYEE_STATUSES = ['ACTIVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  RESIGNED: 'Resigned',
  TERMINATED: 'Terminated',
  RETIRED: 'Retired',
};
/** Statuses that end employment: they need a leaving date and reason. */
export const LEFT_STATUSES: readonly EmployeeStatus[] = ['RESIGNED', 'TERMINATED', 'RETIRED'];

export const STAFF_ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE'] as const;
export type StaffAttendanceStatus = (typeof STAFF_ATTENDANCE_STATUSES)[number];
export const STAFF_ATTENDANCE_STATUS_LABELS: Record<StaffAttendanceStatus, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
};

export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  PENDING: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export const PAY_COMPONENT_TYPES = ['EARNING', 'DEDUCTION'] as const;
export type PayComponentType = (typeof PAY_COMPONENT_TYPES)[number];
export const PAY_COMPONENT_TYPE_LABELS: Record<PayComponentType, string> = { EARNING: 'Allowance', DEDUCTION: 'Deduction' };

export const PAYROLL_STATUSES = ['DRAFT', 'FINALIZED', 'PAID', 'REVERSED'] as const;
export type PayrollStatus = (typeof PAYROLL_STATUSES)[number];
export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  DRAFT: 'Draft',
  FINALIZED: 'Finalized',
  PAID: 'Paid',
  REVERSED: 'Reversed',
};

// ── Calendar ─────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Weekday of a `YYYY-MM-DD` date. */
export const weekdayOf = (date: string): Weekday => WEEKDAYS[(new Date(utc(date)).getUTCDay() + 6) % 7]!;

export interface DateRange {
  startDate: string;
  endDate: string;
}

/** First and last day of a `YYYY-MM` period. */
export function monthRange(period: string): DateRange {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { startDate: `${period}-01`, endDate: `${period}-${String(last).padStart(2, '0')}` };
}

/**
 * Working dates between two dates (inclusive): the organization's working weekdays, excluding holidays.
 */
export function workingDates(range: DateRange, workingDays: readonly Weekday[], holidays: readonly DateRange[]): string[] {
  const out: string[] = [];
  const days = new Set(workingDays);
  for (let t = utc(range.startDate); t <= utc(range.endDate); t += DAY_MS) {
    const d = iso(t);
    if (!days.has(weekdayOf(d))) continue;
    if (holidays.some((h) => h.startDate <= d && d <= h.endDate)) continue;
    out.push(d);
  }
  return out;
}

/** The part of `range` inside `within`, or null when they don't overlap. */
export function overlap(range: DateRange, within: DateRange): DateRange | null {
  const startDate = range.startDate > within.startDate ? range.startDate : within.startDate;
  const endDate = range.endDate < within.endDate ? range.endDate : within.endDate;
  return startDate <= endDate ? { startDate, endDate } : null;
}

// ── Payroll ──────────────────────────────────────────────────────────────────

export interface SalaryItemInput {
  name: string;
  type: PayComponentType;
  amount: number;
}

export interface PayslipLineResult {
  name: string;
  type: PayComponentType;
  amount: number;
}

export interface PayslipResult {
  lines: PayslipLineResult[];
  gross: number;
  deductions: number;
  net: number;
  /** Deduction for unpaid days, included in `deductions`. */
  unpaidDeduction: number;
}

/** Name of the payslip line for unpaid days. */
export const UNPAID_DAYS_LINE = 'Unpaid days';

/**
 * One employee's pay for a month.
 * - Gross = basic + allowances.
 * - Unpaid days (absences, unpaid leave; half days count 0.5) are deducted pro rata from gross over the month's
 *   working days, rounded to the cent.
 * - Fixed deductions follow, each only up to what is left, so net pay is never negative.
 * - Employees who joined or left during the month are paid for the working days they were employed:
 *   `payableDays` < `workingDays`.
 */
export function computePayslip(input: {
  basic: number;
  items: readonly SalaryItemInput[];
  workingDays: number;
  payableDays: number;
  unpaidDays: number;
}): PayslipResult {
  const basic = toCents(input.basic);
  const lines: PayslipLineResult[] = [{ name: 'Basic salary', type: 'EARNING', amount: fromCents(basic) }];
  let gross = basic;
  for (const i of input.items) {
    if (i.type !== 'EARNING') continue;
    const a = toCents(i.amount);
    if (a <= 0) continue;
    gross += a;
    lines.push({ name: i.name, type: 'EARNING', amount: fromCents(a) });
  }
  // Days not paid: not employed for part of the month, plus absences and unpaid leave while employed.
  const halves = Math.max(0, Math.round((input.workingDays - input.payableDays + input.unpaidDays) * 2));
  const unpaid = input.workingDays > 0 ? Math.min(gross, Math.round((gross * halves) / (input.workingDays * 2))) : 0;
  let left = gross - unpaid;
  let deductions = 0;
  if (unpaid > 0) {
    deductions += unpaid;
    lines.push({ name: UNPAID_DAYS_LINE, type: 'DEDUCTION', amount: fromCents(unpaid) });
  }
  for (const i of input.items) {
    if (i.type !== 'DEDUCTION') continue;
    const a = Math.min(toCents(i.amount), left);
    if (a <= 0) continue;
    left -= a;
    deductions += a;
    lines.push({ name: i.name, type: 'DEDUCTION', amount: fromCents(a) });
  }
  return { lines, gross: fromCents(gross), deductions: fromCents(deductions), net: fromCents(gross - deductions), unpaidDeduction: fromCents(unpaid) };
}

/** Unpaid day weight of an attendance status. */
export const unpaidWeight = (status: StaffAttendanceStatus): number => (status === 'ABSENT' ? 1 : status === 'HALF_DAY' ? 0.5 : 0);

export const employeeName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();
