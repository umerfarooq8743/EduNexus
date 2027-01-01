import type { WorkflowLink } from '@/features/workflows/types';
import type { BalanceSheet, ConcessionStatus, FeeReminderKind, NotificationChannel, PaymentLinkStatus, ConcessionType, FeeFrequency, FeeVoucherStatus, IncomeStatement, JournalSource, LedgerAccountType, PaymentMethod, PayoutStatus } from '@school/shared';

export interface StudentBrief {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
}

export interface FeeOptions {
  campuses: { id: string; name: string; code: string }[];
  academicYears: { id: string; name: string; startDate: string; endDate: string; isCurrent: boolean }[];
  classes: { id: string; name: string; campusId: string; gradeLevel: number }[];
  sections: { id: string; name: string; classId: string; campusId: string }[];
  feeHeads: { id: string; name: string; code: string; defaultFrequency: FeeFrequency }[];
}

export interface FeeHead {
  id: string;
  name: string;
  code: string;
  description: string | null;
  defaultFrequency: FeeFrequency;
  sortOrder: number;
  isActive: boolean;
  usedInStructures: number;
  billed: boolean;
  incomeAccountId: string | null;
  incomeAccount: { id: string; code: string; name: string } | null;
}

export interface IncomeAccountOption {
  id: string;
  code: string;
  name: string;
  isDefault: boolean;
}

export interface ReminderResult {
  kind: FeeReminderKind;
  kindLabel: string;
  dueFrom: string | null;
  dueTo: string;
  vouchers: number;
  toSend: number;
  students: number;
  guardians: number;
  withoutContact: number;
  recentlyReminded: number;
  balance: number;
  channels: NotificationChannel[];
  sent: number;
}

export interface PaymentLink {
  id: string;
  provider: string;
  url: string;
  amount: number;
  currency: string;
  status: PaymentLinkStatus;
  expiresAt: string;
  failureReason: string | null;
  settledAt: string | null;
  createdAt: string;
  payment: { id: string; receiptNumber: string } | null;
  createdBy: { firstName: string; lastName: string };
}

export interface FeeStructure {
  id: string;
  campusId: string;
  academicYearId: string;
  classId: string;
  name: string;
  dueDay: number;
  lateFee: number;
  isActive: boolean;
  campus: { id: string; name: string };
  academicYear: { id: string; name: string; isCurrent: boolean };
  schoolClass: { id: string; name: string };
  items: { id: string; feeHeadId: string; amount: number; frequency: FeeFrequency; feeHead: { id: string; name: string; code: string } }[];
  monthlyTotal: number;
  vouchers?: number;
}

export interface VoucherRow {
  id: string;
  campusId: string;
  number: string;
  period: string;
  issueDate: string;
  dueDate: string;
  grossAmount: number;
  concessionAmount: number;
  netAmount: number;
  lateFee: number;
  fineAmount: number;
  paidAmount: number;
  status: FeeVoucherStatus;
  cancelledAt: string | null;
  cancelReason: string | null;
  student: StudentBrief;
  section: { id: string; name: string };
  schoolClass: { id: string; name: string };
  balance: number;
  overdue: boolean;
  lateFeeIfPaidToday: number;
  payableToday: number;
}

export interface PaymentRow {
  id: string;
  campusId: string;
  receiptNumber: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  note: string | null;
  reason: string | null;
  reversalOfId: string | null;
  createdAt: string;
  voucher: { id: string; number: string; period: string };
  student: StudentBrief;
  receivedBy: { id: string; firstName: string; lastName: string };
  reversal: { id: string; receiptNumber: string } | null;
  reversalOf: { id: string; receiptNumber: string } | null;
}

export interface VoucherDetail extends VoucherRow {
  campus: { id: string; name: string; address: Record<string, string | null>; phone: string | null; email: string | null };
  academicYear: { id: string; name: string };
  cancelledBy: { firstName: string; lastName: string } | null;
  lines: { id: string; position: number; description: string; amount: number; concession: number; net: number }[];
  payments: {
    id: string;
    receiptNumber: string;
    amount: number;
    method: PaymentMethod;
    reference: string | null;
    paidOn: string;
    note: string | null;
    reason: string | null;
    reversalOfId: string | null;
    createdAt: string;
    receivedBy: { firstName: string; lastName: string };
    reversal: { id: string; receiptNumber: string } | null;
  }[];
  organization: { name: string; currency: string; logoUrl: string | null } | null;
  refunds: { id: string; number: string; amount: number; status: PayoutStatus; reason: string; createdAt: string; workflow?: WorkflowLink | null }[];
  refundable: number;
  canRefund: boolean;
  canReceive: boolean;
  canReverse: boolean;
  canCancel: boolean;
  paymentLinks: PaymentLink[];
  onlinePayments: { provider: string; providerLabel: string; configured: boolean; note: string };
  canCreatePaymentLink: boolean;
}

export type VoucherPrint = VoucherRow & Pick<VoucherDetail, 'campus' | 'lines' | 'organization'>;

export interface GenerateResult {
  period: string;
  periodLabel: string;
  academicYear: string;
  students: number;
  toCreate: number;
  created: number;
  skipped: { ALREADY_ISSUED: number; NO_FEE_STRUCTURE: number; NOTHING_TO_BILL: number };
  classesWithoutStructure: string[];
  totals: { gross: number; concession: number; net: number };
}

export interface Concession {
  id: string;
  campusId: string;
  type: ConcessionType;
  value: number;
  reason: string;
  status: ConcessionStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  student: StudentBrief;
  academicYear: { id: string; name: string };
  feeHead: { id: string; name: string } | null;
  requestedBy: { id: string; firstName: string; lastName: string };
  decidedBy: { id: string; firstName: string; lastName: string } | null;
  canApprove: boolean;
  canReject: boolean;
  canRevoke: boolean;
  workflow?: WorkflowLink | null;
}

export interface FeeOverview {
  today: string;
  period: string;
  collectedToday: number;
  collectedThisMonth: number;
  outstanding: number;
  openVouchers: number;
  overdue: number;
  overdueVouchers: number;
  thisMonth: { vouchers: number; billed: number; collected: number; collectionRate: number | null };
  byMethod: { method: PaymentMethod; amount: number }[];
  daily: { date: string; amount: number }[];
  pendingConcessions: number;
  recentPayments: { id: string; receiptNumber: string; amount: number; method: PaymentMethod; paidOn: string; reversalOfId: string | null; student: StudentBrief; voucher: { id: string; number: string } }[];
}

export interface Defaulter {
  id: string;
  studentId: string;
  balance: number;
  vouchers: number;
  oldestDue: string | null;
  daysOverdue: number;
  student: StudentBrief;
  className: string | null;
  sectionName: string | null;
  guardian: { name: string; phone: string | null } | null;
}

export interface StudentFees {
  student: StudentBrief;
  totals: { billed: number; paid: number; balance: number; overdue: number };
  vouchers: VoucherRow[];
  payments: { id: string; receiptNumber: string; amount: number; method: PaymentMethod; paidOn: string; reversalOfId: string | null; reason: string | null; voucher: { id: string; number: string } }[];
  concessions: { id: string; type: ConcessionType; value: number; status: ConcessionStatus; reason: string; feeHead: { name: string } | null; academicYear: { name: string } }[];
}

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  description: string | null;
  systemKey: string | null;
  isSystem: boolean;
  isActive: boolean;
  debit: number;
  credit: number;
  balance: number;
}

export interface JournalEntry {
  id: string;
  campusId: string | null;
  number: string;
  entryDate: string;
  source: JournalSource;
  memo: string;
  reversalOfId: string | null;
  createdAt: string;
  campus: { id: string; name: string } | null;
  createdBy: { id: string; firstName: string; lastName: string };
  reversal: { id: string; number: string } | null;
  reversalOf: { id: string; number: string } | null;
  lines: { id: string; position: number; debit: number; credit: number; note: string | null; account: { id: string; code: string; name: string; type: LedgerAccountType } }[];
  total: number;
}

export interface TrialBalance {
  asOf: string;
  rows: { account: { id: string; code: string; name: string; type: LedgerAccountType }; debit: number; credit: number; normalSide: 'DEBIT' | 'CREDIT' }[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

export interface CollectionReport {
  from: string;
  to: string;
  total: number;
  receipts: number;
  reversals: { count: number; amount: number };
  byDay: { date: string; amount: number; count: number }[];
  byMethod: { method: PaymentMethod; amount: number; count: number }[];
  byCashier: { userId: string; name: string; amount: number; count: number }[];
}

type Person = { id: string; firstName: string; lastName: string };

/** Fields shared by expenses and fee refunds. */
export interface Payout {
  id: string;
  campusId: string;
  number: string;
  amount: number;
  status: PayoutStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  paidOn: string | null;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  createdAt: string;
  campus: { id: string; name: string };
  requestedBy: Person;
  decidedBy: Person | null;
  paidBy: Person | null;
  reversedBy: Person | null;
  canApprove: boolean;
  canReject: boolean;
  canWithdraw: boolean;
  canPay: boolean;
  workflow?: WorkflowLink | null;
  canReverse: boolean;
}

export interface Expense extends Payout {
  payee: string;
  description: string;
  billReference: string | null;
  expenseDate: string;
  account: { id: string; code: string; name: string };
}

export interface Refund extends Payout {
  reason: string;
  approvedOn: string | null;
  student: StudentBrief;
  voucher: { id: string; number: string; period: string };
}

export type IncomeStatementData = IncomeStatement & { from: string; to: string };
export type BalanceSheetData = BalanceSheet & { asOf: string };

export interface BookClosings {
  closedThrough: string | null;
  canClose: boolean;
  items: {
    id: string;
    throughDate: string;
    netSurplus: number;
    createdAt: string;
    closedBy: { firstName: string; lastName: string };
    reopenedAt: string | null;
    reopenedBy: { firstName: string; lastName: string } | null;
    reopenReason: string | null;
    isLatest: boolean;
  }[];
}
export interface ClosingPreview {
  throughDate: string;
  campuses: { campus: string | null; net: number }[];
  net: number;
}
