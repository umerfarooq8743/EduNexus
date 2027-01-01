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
  /** Allowances: counts towards income tax (default yes). */
  isTaxable?: boolean;
  /** Deductions: a fixed income-tax amount; left out when a tax table applies. */
  isIncomeTax?: boolean;
}

export interface PayslipLineResult {
  name: string;
  type: PayComponentType;
  amount: number;
}

export interface TaxSlab {
  /** Yearly taxable pay above this amount … */
  from: number;
  /** … is taxed at this percentage, up to the next slab. */
  rate: number;
}

export interface PayslipResult {
  lines: PayslipLineResult[];
  gross: number;
  deductions: number;
  net: number;
  /** Deduction for unpaid days, included in `deductions`. */
  unpaidDeduction: number;
  overtimePay: number;
  /** One-off earnings (leave encashment, bonuses), included in `gross`. */
  extrasPay: number;
  incomeTax: number;
  /** What was actually taken for each loan (never more than what is left of the pay). */
  loanDeductions: { loanId: string; amount: number }[];
}

/**
 * A one-off earning for one month: leave encashment or a bonus. Like overtime it isn't reduced by unpaid days,
 * and when taxable it is taxed on top of the month's regular pay (see `computePayslip`).
 */
export interface PayslipExtra {
  name: string;
  amount: number;
  isTaxable: boolean;
}

/** Name of the payslip line for unpaid days. */
export const UNPAID_DAYS_LINE = 'Unpaid days';
export const INCOME_TAX_LINE = 'Income tax';

/** Payslip line names are stored in 80 characters. */
export const payslipLineName = (name: string): string => (name.length <= 80 ? name : `${name.slice(0, 79).trimEnd()}…`);
/** Payslip line for encashed leave, e.g. "Leave encashment: Annual leave (3 days)". */
export const encashmentLineName = (leaveType: string, days: number): string =>
  payslipLineName(`Leave encashment: ${leaveType} (${days} day${days === 1 ? '' : 's'})`);
/** Payslip line for a one-off bonus, e.g. "Bonus: Eid bonus". */
export const bonusLineName = (reason: string): string => payslipLineName(`Bonus: ${reason}`);

/**
 * Pay for encashed leave days: basic salary ÷ the month's working days, times the days, to the cent. It is the
 * same working-day rate the payslip uses for unpaid days (`computePayslip`), taken on basic salary only.
 */
export function encashmentPay(input: { basic: number; workingDays: number; days: number }): number {
  const halves = Math.round(input.days * 2);
  if (input.workingDays <= 0 || halves <= 0) return 0;
  return fromCents(Math.round((toCents(input.basic) * halves) / (input.workingDays * 2)));
}

/** Slabs must start at 0 and rise; rates are 0–100%. Returns the problem, or null. */
export function taxSlabsProblem(slabs: readonly TaxSlab[]): string | null {
  if (!slabs.length) return 'Add at least one slab.';
  if (toCents(slabs[0]!.from) !== 0) return 'The first slab must start at 0.';
  for (const [i, s] of slabs.entries()) {
    if (s.rate < 0 || s.rate > 100) return 'Rates must be between 0% and 100%.';
    if (i > 0 && toCents(s.from) <= toCents(slabs[i - 1]!.from)) return 'Each slab must start above the one before it.';
  }
  return null;
}

/** Progressive tax on a year's taxable pay: each slab's rate applies only to the pay inside that slab. */
export function annualTax(yearly: number, slabs: readonly TaxSlab[]): number {
  let tax = 0;
  slabs.forEach((s, i) => {
    const next = slabs[i + 1]?.from ?? Infinity;
    const inside = Math.min(yearly, next) - s.from;
    if (inside > 0) tax += (inside * s.rate) / 100;
  });
  return fromCents(toCents(tax));
}

/** Overtime pay: basic ÷ (working days × hours per day) gives the hourly rate, times the multiplier. */
export function overtimePay(input: { basic: number; workingDays: number; hours: number; hoursPerDay: number; multiplier: number }): number {
  const hoursInMonth = input.workingDays * input.hoursPerDay;
  if (hoursInMonth <= 0 || input.hours <= 0) return 0;
  return fromCents(toCents((input.basic / hoursInMonth) * input.multiplier * input.hours));
}

/**
 * One employee's pay for a month.
 * - Gross = basic + allowances + overtime.
 * - Unpaid days (absences, unpaid leave; half days count 0.5) are deducted pro rata from basic and allowances
 *   over the month's working days, rounded to the cent. Overtime isn't reduced by them.
 * - One-off earnings (leave encashment, bonuses) follow overtime; unpaid days don't reduce them either.
 * - Income tax, when a tax table applies: the month's regular taxable pay is taxed as one twelfth of a full year.
 *   Overtime and taxable one-offs are added on top, so a busy month isn't taxed as if every month were like it.
 * - Fixed deductions and then loan instalments follow, each only up to what is left, so net pay is never negative.
 * - Employees who joined or left during the month are paid for the working days they were employed:
 *   `payableDays` < `workingDays`.
 */
export function computePayslip(input: {
  basic: number;
  items: readonly SalaryItemInput[];
  workingDays: number;
  payableDays: number;
  unpaidDays: number;
  overtime?: { hours: number; hoursPerDay: number; multiplier: number };
  extras?: readonly PayslipExtra[];
  taxSlabs?: readonly TaxSlab[] | null;
  loans?: readonly { loanId: string; name: string; amount: number }[];
}): PayslipResult {
  const basic = toCents(input.basic);
  const lines: PayslipLineResult[] = [{ name: 'Basic salary', type: 'EARNING', amount: fromCents(basic) }];
  let regular = basic;
  let taxable = basic;
  for (const i of input.items) {
    if (i.type !== 'EARNING') continue;
    const a = toCents(i.amount);
    if (a <= 0) continue;
    regular += a;
    if (i.isTaxable !== false) taxable += a;
    lines.push({ name: i.name, type: 'EARNING', amount: fromCents(a) });
  }
  const overtime = input.overtime ? toCents(overtimePay({ basic: input.basic, workingDays: input.workingDays, ...input.overtime })) : 0;
  if (overtime > 0) lines.push({ name: `Overtime (${input.overtime!.hours} h)`, type: 'EARNING', amount: fromCents(overtime) });
  let extras = 0;
  let taxableExtras = 0;
  for (const x of input.extras ?? []) {
    const a = toCents(x.amount);
    if (a <= 0) continue;
    extras += a;
    if (x.isTaxable) taxableExtras += a;
    lines.push({ name: payslipLineName(x.name), type: 'EARNING', amount: fromCents(a) });
  }
  const gross = regular + overtime + extras;
  // Days not paid: not employed for part of the month, plus absences and unpaid leave while employed.
  const halves = Math.max(0, Math.round((input.workingDays - input.payableDays + input.unpaidDays) * 2));
  const unpaid = input.workingDays > 0 ? Math.min(regular, Math.round((regular * halves) / (input.workingDays * 2))) : 0;
  let left = gross - unpaid;
  let deductions = 0;
  const take = (name: string, wanted: number): number => {
    const a = Math.min(wanted, left);
    if (a <= 0) return 0;
    left -= a;
    deductions += a;
    lines.push({ name, type: 'DEDUCTION', amount: fromCents(a) });
    return a;
  };
  if (unpaid > 0) {
    deductions += unpaid;
    lines.push({ name: UNPAID_DAYS_LINE, type: 'DEDUCTION', amount: fromCents(unpaid) });
  }
  let incomeTax = 0;
  if (input.taxSlabs) {
    const yearly = fromCents(12 * Math.round((taxable * (regular - unpaid)) / regular));
    const base = toCents(annualTax(yearly, input.taxSlabs));
    const onOneOffs = toCents(annualTax(yearly + fromCents(overtime + taxableExtras), input.taxSlabs)) - base;
    incomeTax = take(INCOME_TAX_LINE, Math.round(base / 12) + onOneOffs);
  }
  for (const i of input.items) {
    if (i.type !== 'DEDUCTION' || (input.taxSlabs && i.isIncomeTax)) continue;
    take(i.name, toCents(i.amount));
  }
  const loanDeductions = (input.loans ?? []).map((l) => ({ loanId: l.loanId, amount: fromCents(take(l.name, toCents(l.amount))) })).filter((l) => l.amount > 0);
  return {
    lines,
    gross: fromCents(gross),
    deductions: fromCents(deductions),
    net: fromCents(gross - deductions),
    unpaidDeduction: fromCents(unpaid),
    overtimePay: fromCents(overtime),
    extrasPay: fromCents(extras),
    incomeTax: fromCents(incomeTax),
    loanDeductions,
  };
}

/**
 * Days of last year's allowance that move into this year: what was left of it, up to the type's limit.
 * Days carried into last year don't roll on again.
 */
export const carriedDays = (type: { daysPerYear: number; carryForwardDays: number }, usedLastYear: number): number =>
  Math.min(type.carryForwardDays, Math.max(0, type.daysPerYear - usedLastYear));

/**
 * Unpaid part of one working day, from the attendance mark and any approved leave that day.
 * Paid half-day leave covers half a day off, so a "half day" mark then costs nothing.
 */
export function unpaidPart(status: StaffAttendanceStatus | undefined, leave: { isPaid: boolean; isHalfDay: boolean } | undefined): number {
  const absent = status ? unpaidWeight(status) : 0;
  if (!leave) return absent;
  if (leave.isPaid) return leave.isHalfDay ? Math.max(0, absent - 0.5) : absent;
  return Math.max(leave.isHalfDay ? 0.5 : 1, absent);
}

export const STAFF_LOAN_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID_OUT'] as const;
export type StaffLoanStatus = (typeof STAFF_LOAN_STATUSES)[number];
export const STAFF_LOAN_STATUS_LABELS: Record<StaffLoanStatus, string> = {
  PENDING: 'Awaiting approval',
  APPROVED: 'Approved, to pay out',
  REJECTED: 'Rejected',
  CANCELLED: 'Withdrawn',
  PAID_OUT: 'Paid out',
};

/** Unpaid day weight of an attendance status. */
export const unpaidWeight = (status: StaffAttendanceStatus): number => (status === 'ABSENT' ? 1 : status === 'HALF_DAY' ? 0.5 : 0);

export const employeeName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();
