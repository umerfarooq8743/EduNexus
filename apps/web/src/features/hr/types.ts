import type { WorkflowLink } from '@/features/workflows/types';
import type { EmployeeStatus, EmploymentType, Gender, LeaveStatus, PayComponentType, PaymentMethod, PayrollStatus, PunchSource, StaffAttendanceSource, StaffAttendanceStatus, StaffLoanStatus, TaxSlab } from '@school/shared';

interface Named {
  id: string;
  name: string;
}
interface Person {
  id: string;
  firstName: string;
  lastName: string;
}

export interface EmployeeBrief {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  campusId: string;
  status: EmployeeStatus;
  designation: Named | null;
  department: Named | null;
}

export interface EmployeeRow {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  email: string | null;
  phone: string | null;
  employmentType: EmploymentType;
  status: EmployeeStatus;
  joinDate: string;
  leftOn: string | null;
  campusId: string;
  userId: string | null;
  campus: Named;
  department: Named | null;
  designation: (Named & { isTeaching: boolean }) | null;
}

export interface EmployeeDetail extends EmployeeRow {
  dateOfBirth: string | null;
  nationalId: string | null;
  address: string | null;
  qualification: string | null;
  departmentId: string | null;
  designationId: string | null;
  leftReason: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  user: { id: string; firstName: string; lastName: string; email: string; status: string } | null;
  canEdit: boolean;
  canDelete: boolean;
  canViewPay: boolean;
  canEditPay: boolean;
  canViewAttendance: boolean;
  canViewLeave: boolean;
}

export interface EmployeeOptions {
  campuses: (Named & { code: string })[];
  departments: Named[];
  designations: (Named & { departmentId: string | null; isTeaching: boolean })[];
  users: (Person & { email: string })[];
}

export interface PayComponent {
  id: string;
  name: string;
  code: string;
  type: PayComponentType;
  sortOrder: number;
  isTaxable: boolean;
  isIncomeTax: boolean;
  isActive: boolean;
}

export interface SalaryRevision {
  id: string;
  effectiveFrom: string;
  basicSalary: number;
  paymentMethod: PaymentMethod;
  bankName: string | null;
  accountTitle: string | null;
  accountNumber: string | null;
  note: string | null;
  createdAt: string;
  createdBy: { firstName: string; lastName: string };
  items: { id: string; amount: number; component: { id: string; name: string; code: string; type: PayComponentType } }[];
  gross: number;
  fixedDeductions: number;
  net: number;
  isCurrent: boolean;
  used: boolean;
}

export interface StaffRegister {
  campusId: string;
  date: string;
  isWorkingDay: boolean;
  isHoliday: boolean;
  isFuture: boolean;
  locked: boolean;
  canMark: boolean;
  employees: {
    employee: EmployeeBrief;
    record: {
      status: StaffAttendanceStatus;
      checkIn: string | null;
      checkOut: string | null;
      note: string | null;
      /** Null for marks made from a device's own punches. */
      markedBy: { firstName: string; lastName: string } | null;
      source: StaffAttendanceSource;
      device: { name: string } | null;
    } | null;
    leave: { name: string; isPaid: boolean; isHalfDay: boolean } | null;
  }[];
}

export interface StaffAttendanceReport {
  period: string;
  items: ({ employee: EmployeeBrief; name: string; workingDays: number; unmarked: number } & Record<StaffAttendanceStatus, number>)[];
}

export interface LeaveType {
  id: string;
  name: string;
  code: string;
  description: string | null;
  daysPerYear: number;
  carryForwardDays: number;
  isPaid: boolean;
  isActive: boolean;
  allowsEncashment: boolean;
  maxEncashDays: number | null;
}

export interface LeaveRequest {
  id: string;
  campusId: string;
  startDate: string;
  endDate: string;
  days: number;
  isHalfDay: boolean;
  reason: string;
  status: LeaveStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  employee: EmployeeBrief & { userId: string | null };
  leaveType: { id: string; name: string; code: string; isPaid: boolean };
  requestedBy: Person;
  decidedBy: Person | null;
  cancelledBy: Person | null;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
  workflow?: WorkflowLink | null;
}

export interface LeaveBalances {
  employee: EmployeeBrief | null;
  year: number | null;
  items: {
    leaveType: { id: string; name: string; code: string; isPaid: boolean; allowsEncashment: boolean; maxEncashDays: number | null };
    allowed: number | null;
    carried: number;
    approved: number;
    pending: number;
    encashed: number;
    encashPending: number;
    remaining: number | null;
  }[];
}

export interface PayrollRun {
  id: string;
  campusId: string;
  number: string;
  period: string;
  status: PayrollStatus;
  workingDays: number;
  employeeCount: number;
  grossTotal: number;
  unpaidTotal: number;
  deductionTotal: number;
  netTotal: number;
  note: string | null;
  calculatedAt: string;
  finalizedAt: string | null;
  paidAt: string | null;
  paidOn: string | null;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  reversedAt: string | null;
  reverseReason: string | null;
  createdAt: string;
  campus: Named;
  createdBy: Person;
  finalizedBy: Person | null;
  paidBy: Person | null;
  reversedBy: Person | null;
}

export interface PayslipLine {
  position: number;
  name: string;
  type: PayComponentType;
  amount: number;
}

export interface PayslipRow {
  id: string;
  employeeId: string;
  employeeName: string;
  designation: string | null;
  department: string | null;
  workingDays: number;
  payableDays: number;
  unpaidDays: number;
  basicSalary: number;
  grossPay: number;
  unpaidDeduction: number;
  totalDeductions: number;
  netPay: number;
  paymentMethod: PaymentMethod;
  bankName: string | null;
  accountNumber: string | null;
  employee: { id: string; employeeNumber: string; userId: string | null };
  lines: PayslipLine[];
}

export interface PayrollRunDetail extends PayrollRun {
  periodLabel: string;
  payslips: PayslipRow[];
  missingSalary: { id: string; employeeNumber: string; name: string }[];
  canRecalculate: boolean;
  canDelete: boolean;
  canFinalize: boolean;
  finalizeBlockedReason: string | null;
  canPay: boolean;
  canReverse: boolean;
  canExport: boolean;
}

export interface PayslipDetail extends PayslipRow {
  createdAt: string;
  periodLabel: string;
  run: { id: string; number: string; period: string; status: PayrollStatus; paidOn: string | null; finalizedAt: string | null };
  campus: { name: string; address: Record<string, string | null | undefined> | null; phone: string | null };
  employee: { id: string; employeeNumber: string; userId: string | null; joinDate: string };
  organization: { name: string; currency: string } | null;
}

export interface MyPayslips {
  employee: EmployeeBrief | null;
  items: { id: string; grossPay: number; totalDeductions: number; netPay: number; periodLabel: string; run: { number: string; period: string; status: PayrollStatus; paidOn: string | null } }[];
}

export interface OvertimeRow {
  id: string;
  date: string;
  hours: number;
  reason: string;
  status: LeaveStatus;
  decisionNote: string | null;
  employee: EmployeeBrief;
  requestedBy: Person;
  decidedBy: Person | null;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
}

export interface StaffLoan {
  id: string;
  number: string;
  amount: number;
  installment: number;
  firstPeriod: string;
  reason: string;
  status: StaffLoanStatus;
  decisionNote: string | null;
  repaid: number;
  balance: number;
  employee: EmployeeBrief;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
  canPayOut: boolean;
  canRepay: boolean;
}

export interface PayrollSettings {
  hoursPerDay: number;
  overtimeMultiplier: number;
}

export interface TaxTable {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  slabs: TaxSlab[];
}

export interface LeaveEncashment {
  id: string;
  campusId: string;
  year: number;
  days: number;
  reason: string;
  status: LeaveStatus;
  fromPeriod: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  employee: EmployeeBrief & { userId: string | null };
  leaveType: { id: string; name: string; code: string };
  requestedBy: Person;
  decidedBy: Person | null;
  cancelledBy: Person | null;
  paidIn: { payslipId: string; runId: string; runNumber: string; periodLabel: string; amount: number } | null;
  inDraft: { runId: string; runNumber: string; amount: number } | null;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
}

export interface PayrollBonus {
  id: string;
  campusId: string;
  period: string;
  periodLabel: string;
  amount: number;
  reason: string;
  isTaxable: boolean;
  createdAt: string;
  employee: EmployeeBrief;
  createdBy: Person;
  locked: boolean;
  canRemove: boolean;
}

export interface StaffClockSettings {
  campusId: string;
  configured: boolean;
  startTime: string | null;
  graceMinutes: number | null;
  updatedAt: string | null;
  canConfigure: boolean;
}

export interface AttendanceDevice {
  id: string;
  campusId: string;
  name: string;
  location: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  campus: Named;
  createdBy: Person;
  revokedBy: Person | null;
  punches: number;
  isActive: boolean;
  canRevoke: boolean;
}

export interface AttendancePunch {
  id: string;
  punchedAt: string;
  localDate: string;
  localTime: string;
  source: PunchSource;
  employee: EmployeeBrief;
  device: { id: string; name: string } | null;
  importedBy: Person | null;
}

export interface PunchDaySummary {
  created: number;
  updated: number;
  kept: number;
  onLeave: number;
  notWorkingDay: number;
  locked: number;
  notOnRoll: number;
}

export interface PunchImportResult {
  dryRun: boolean;
  totalRows: number;
  validRows: number;
  failedRows: number;
  newPunches: number;
  imported: number;
  duplicates: number;
  errors: { row: number; field: string | null; message: string }[];
  days: PunchDaySummary | null;
  jobId: string | null;
}
