// Finance (Phase D): fee setup, vouchers, payments, concessions and double-entry bookkeeping.
// All money arithmetic is done in integer cents so totals never drift.

export const FEE_FREQUENCIES = ['MONTHLY', 'ANNUAL', 'ONE_TIME'] as const;
export type FeeFrequency = (typeof FEE_FREQUENCIES)[number];
export const FEE_FREQUENCY_LABELS: Record<FeeFrequency, string> = {
  MONTHLY: 'Every month',
  ANNUAL: 'Once per academic year',
  ONE_TIME: 'Once per student',
};

export const FEE_VOUCHER_STATUSES = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;
export type FeeVoucherStatus = (typeof FEE_VOUCHER_STATUSES)[number];
export const FEE_VOUCHER_STATUS_LABELS: Record<FeeVoucherStatus, string> = {
  UNPAID: 'Unpaid',
  PARTIALLY_PAID: 'Partly paid',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
};

export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'ONLINE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  CARD: 'Card',
  ONLINE: 'Online',
};

export const CONCESSION_TYPES = ['PERCENTAGE', 'FIXED'] as const;
export type ConcessionType = (typeof CONCESSION_TYPES)[number];
export const CONCESSION_TYPE_LABELS: Record<ConcessionType, string> = { PERCENTAGE: 'Percentage', FIXED: 'Fixed amount' };

export const CONCESSION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'] as const;
export type ConcessionStatus = (typeof CONCESSION_STATUSES)[number];
export const CONCESSION_STATUS_LABELS: Record<ConcessionStatus, string> = {
  PENDING: 'Awaiting approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  REVOKED: 'Revoked',
};

/** Expenses and fee refunds share one lifecycle. */
export const PAYOUT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID', 'REVERSED'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  PENDING: 'Awaiting approval',
  APPROVED: 'Approved, to pay',
  REJECTED: 'Rejected',
  CANCELLED: 'Withdrawn',
  PAID: 'Paid',
  REVERSED: 'Reversed',
};
/** Refunds that count against what was paid on a voucher. */
export const ACTIVE_PAYOUT_STATUSES = ['PENDING', 'APPROVED', 'PAID'] as const satisfies readonly PayoutStatus[];

export const LEDGER_ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];
export const LEDGER_ACCOUNT_TYPE_LABELS: Record<LedgerAccountType, string> = {
  ASSET: 'Asset',
  LIABILITY: 'Liability',
  EQUITY: 'Equity',
  INCOME: 'Income',
  EXPENSE: 'Expense',
};
/** Accounts whose balance normally sits on the debit side. */
export const DEBIT_NORMAL: Record<LedgerAccountType, boolean> = { ASSET: true, EXPENSE: true, LIABILITY: false, EQUITY: false, INCOME: false };

export const JOURNAL_SOURCES = ['FEE_VOUCHER', 'FEE_VOUCHER_CANCEL', 'LATE_FEE', 'FEE_PAYMENT', 'FEE_PAYMENT_REVERSAL', 'MANUAL', 'MANUAL_REVERSAL', 'PAYROLL', 'PAYROLL_PAYMENT', 'PAYROLL_REVERSAL', 'EXPENSE', 'EXPENSE_PAYMENT', 'EXPENSE_REVERSAL', 'FEE_REFUND', 'FEE_REFUND_PAYMENT', 'FEE_REFUND_REVERSAL', 'STAFF_LOAN', 'STAFF_LOAN_REPAYMENT', 'LIBRARY_FINE', 'YEAR_CLOSE', 'YEAR_REOPEN', 'ASSET_DEPRECIATION', 'ASSET_DEPRECIATION_REVERSAL'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  FEE_VOUCHER: 'Fee voucher issued',
  FEE_VOUCHER_CANCEL: 'Fee voucher cancelled',
  LATE_FEE: 'Late fee charged',
  FEE_PAYMENT: 'Fee received',
  FEE_PAYMENT_REVERSAL: 'Payment reversed',
  MANUAL: 'Manual journal',
  MANUAL_REVERSAL: 'Manual journal reversed',
  PAYROLL: 'Payroll finalized',
  PAYROLL_PAYMENT: 'Salaries paid',
  PAYROLL_REVERSAL: 'Payroll reversed',
  EXPENSE: 'Expense approved',
  EXPENSE_PAYMENT: 'Expense paid',
  EXPENSE_REVERSAL: 'Expense reversed',
  FEE_REFUND: 'Refund approved',
  FEE_REFUND_PAYMENT: 'Refund paid',
  FEE_REFUND_REVERSAL: 'Refund reversed',
  STAFF_LOAN: 'Staff loan paid out',
  STAFF_LOAN_REPAYMENT: 'Staff loan repaid',
  LIBRARY_FINE: 'Library fine received',
  YEAR_CLOSE: 'Books closed',
  YEAR_REOPEN: 'Books reopened',
  ASSET_DEPRECIATION: 'Depreciation posted',
  ASSET_DEPRECIATION_REVERSAL: 'Depreciation reversed',
};

/** System accounts every organization gets; fee posting uses them. */
export const SYSTEM_ACCOUNTS = [
  { key: 'CASH', code: '1000', name: 'Cash in hand', type: 'ASSET' },
  { key: 'BANK', code: '1010', name: 'Bank', type: 'ASSET' },
  { key: 'FEE_RECEIVABLE', code: '1100', name: 'Fees receivable', type: 'ASSET' },
  { key: 'CLOSED_SURPLUS', code: '3900', name: 'Surplus of closed years', type: 'EQUITY' },
  { key: 'FEE_INCOME', code: '4000', name: 'Fee income', type: 'INCOME' },
  { key: 'LATE_FEE_INCOME', code: '4090', name: 'Late fee income', type: 'INCOME' },
  { key: 'LIBRARY_FINES', code: '4100', name: 'Library fines', type: 'INCOME' },
  { key: 'FEE_CONCESSIONS', code: '5100', name: 'Fee concessions and scholarships', type: 'EXPENSE' },
  { key: 'SALARY_EXPENSE', code: '5000', name: 'Salaries and wages', type: 'EXPENSE' },
  { key: 'SALARIES_PAYABLE', code: '2100', name: 'Salaries payable', type: 'LIABILITY' },
  { key: 'PAYROLL_DEDUCTIONS', code: '2110', name: 'Payroll deductions payable', type: 'LIABILITY' },
  { key: 'STAFF_LOANS', code: '1200', name: 'Staff loans and advances', type: 'ASSET' },
  /** Contra-asset: an asset account that carries a credit balance. */
  { key: 'ACCUMULATED_DEPRECIATION', code: '1590', name: 'Accumulated depreciation', type: 'ASSET' },
  { key: 'ACCOUNTS_PAYABLE', code: '2000', name: 'Accounts payable', type: 'LIABILITY' },
  { key: 'REFUNDS_PAYABLE', code: '2010', name: 'Fee refunds payable', type: 'LIABILITY' },
  { key: 'FEE_REFUNDS', code: '5110', name: 'Fee refunds', type: 'EXPENSE' },
  { key: 'DEPRECIATION_EXPENSE', code: '5200', name: 'Depreciation', type: 'EXPENSE' },
  { key: 'GENERAL_EXPENSE', code: '5900', name: 'General expenses', type: 'EXPENSE' },
] as const satisfies readonly { key: string; code: string; name: string; type: LedgerAccountType }[];
export type SystemAccountKey = (typeof SYSTEM_ACCOUNTS)[number]['key'];

/** Payment methods that land in the bank account rather than the cash drawer. */
export const accountForMethod = (method: PaymentMethod): SystemAccountKey => (method === 'CASH' ? 'CASH' : 'BANK');

// ── Money ────────────────────────────────────────────────────────────────────

/** Amount → integer cents (rounded half away from zero). */
export function toCents(amount: number | string): number {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(n)) throw new RangeError(`Not a number: ${String(amount)}`);
  return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-6);
}
export const fromCents = (cents: number): number => cents / 100;

/** Billing period `YYYY-MM` validity. */
export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// ── Voucher calculation ──────────────────────────────────────────────────────

export interface StructureItemInput {
  feeHeadId: string;
  feeHeadName: string;
  amount: number;
  frequency: FeeFrequency;
}
export interface ConcessionInput {
  id: string;
  feeHeadId: string | null; // null = every fee head
  type: ConcessionType;
  value: number;
}
export interface BilledBefore {
  /** Fee heads already billed to this student in this academic year (live vouchers). */
  thisYear: ReadonlySet<string>;
  /** Fee heads ever billed to this student (live vouchers). */
  ever: ReadonlySet<string>;
}
export interface VoucherLineResult {
  feeHeadId: string;
  description: string;
  amount: number;
  concession: number;
  net: number;
}
export interface VoucherTotals {
  lines: VoucherLineResult[];
  gross: number;
  concession: number;
  net: number;
}

/**
 * Lines for one student's voucher for one month.
 * - MONTHLY heads are billed every month; ANNUAL heads once per academic year; ONE_TIME heads once per student.
 * - Approved concessions apply per line in the order given: percentages of the line amount (rounded to the cent),
 *   fixed amounts up to what is left of the line. A line never goes below zero.
 */
export function computeVoucherLines(items: readonly StructureItemInput[], concessions: readonly ConcessionInput[], billed: BilledBefore): VoucherTotals {
  const lines: VoucherLineResult[] = [];
  for (const item of items) {
    if (item.frequency === 'ANNUAL' && billed.thisYear.has(item.feeHeadId)) continue;
    if (item.frequency === 'ONE_TIME' && billed.ever.has(item.feeHeadId)) continue;
    const amount = toCents(item.amount);
    if (amount <= 0) continue;
    let remaining = amount;
    for (const c of concessions) {
      if (c.feeHeadId !== null && c.feeHeadId !== item.feeHeadId) continue;
      if (remaining <= 0) break;
      const off = c.type === 'PERCENTAGE' ? Math.round((amount * Math.min(Math.max(c.value, 0), 100)) / 100) : toCents(c.value);
      remaining -= Math.min(Math.max(off, 0), remaining);
    }
    lines.push({ feeHeadId: item.feeHeadId, description: item.feeHeadName, amount: fromCents(amount), concession: fromCents(amount - remaining), net: fromCents(remaining) });
  }
  const sum = (f: (l: VoucherLineResult) => number) => fromCents(lines.reduce((t, l) => t + toCents(f(l)), 0));
  return { lines, gross: sum((l) => l.amount), concession: sum((l) => l.concession), net: sum((l) => l.net) };
}

/** Total due on a voucher: net + any late fee charged. */
export function voucherTotal(v: { netAmount: number; fineAmount: number }): number {
  return fromCents(toCents(v.netAmount) + toCents(v.fineAmount));
}
export function voucherBalance(v: { netAmount: number; fineAmount: number; paidAmount: number }): number {
  return fromCents(toCents(v.netAmount) + toCents(v.fineAmount) - toCents(v.paidAmount));
}
/** Status from amounts (cancelled vouchers keep their status). */
export function voucherStatusFor(v: { netAmount: number; fineAmount: number; paidAmount: number }): Exclude<FeeVoucherStatus, 'CANCELLED'> {
  const paid = toCents(v.paidAmount);
  if (paid <= 0) return toCents(v.netAmount) + toCents(v.fineAmount) === 0 ? 'PAID' : 'UNPAID';
  return paid >= toCents(v.netAmount) + toCents(v.fineAmount) ? 'PAID' : 'PARTIALLY_PAID';
}
/** Is a late fee due if paid on `onDate` (YYYY-MM-DD)? Charged once, only after the due date. */
export function lateFeeDue(v: { dueDate: string; lateFee: number; fineAmount: number }, onDate: string): number {
  return onDate > v.dueDate && toCents(v.fineAmount) === 0 && toCents(v.lateFee) > 0 ? v.lateFee : 0;
}

// ── Fee reminders ────────────────────────────────────────────────────────────

export const FEE_REMINDER_KINDS = ['OVERDUE', 'DUE_SOON'] as const;
export type FeeReminderKind = (typeof FEE_REMINDER_KINDS)[number];
export const FEE_REMINDER_KIND_LABELS: Record<FeeReminderKind, string> = {
  OVERDUE: 'Past the due date',
  DUE_SOON: 'Due in the next few days',
};
/** A voucher's guardians are reminded at most once in this many days. */
export const FEE_REMINDER_COOLDOWN_DAYS = 3;

const shiftIsoDate = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Due dates a reminder run covers (inclusive, `YYYY-MM-DD`): overdue vouchers fell due before today;
 * "due soon" vouchers fall due from today up to `dueWithinDays` days ahead.
 */
export function reminderDueWindow(kind: FeeReminderKind, today: string, dueWithinDays = 0): { from: string | null; to: string } {
  if (kind === 'OVERDUE') return { from: null, to: shiftIsoDate(today, -1) };
  return { from: today, to: shiftIsoDate(today, Math.max(0, dueWithinDays)) };
}

// ── Income accounts per fee head ─────────────────────────────────────────────

/**
 * Credits per income account for billed lines, merged by account in order of first use. Lines without
 * their own account go to `defaultAccountId` (the organization's fee income account). Totals are exact:
 * the credits always add up to the sum of the line amounts.
 */
export function incomeByAccount(lines: readonly { incomeAccountId: string | null; amount: number }[], defaultAccountId: string): { accountId: string; amount: number }[] {
  const by = new Map<string, number>();
  for (const l of lines) {
    const id = l.incomeAccountId ?? defaultAccountId;
    by.set(id, (by.get(id) ?? 0) + toCents(l.amount));
  }
  return [...by].filter(([, cents]) => cents !== 0).map(([accountId, cents]) => ({ accountId, amount: fromCents(cents) }));
}

// ── Journals ─────────────────────────────────────────────────────────────────

export interface JournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
}
/** A valid journal has ≥ 2 lines, each strictly one-sided and positive, and debits = credits. */
export function journalProblem(lines: readonly JournalLineInput[]): string | null {
  if (lines.length < 2) return 'A journal needs at least two lines.';
  let dr = 0;
  let cr = 0;
  for (const l of lines) {
    const d = toCents(l.debit);
    const c = toCents(l.credit);
    if (d < 0 || c < 0) return 'Amounts cannot be negative.';
    if ((d > 0) === (c > 0)) return 'Each line must be either a debit or a credit.';
    dr += d;
    cr += c;
  }
  if (dr !== cr) return `Debits (${fromCents(dr).toFixed(2)}) and credits (${fromCents(cr).toFixed(2)}) must be equal.`;
  return null;
}
/** Merge lines on the same account and side, dropping zero lines (keeps posted journals compact). */
export function compactLines(lines: readonly JournalLineInput[]): JournalLineInput[] {
  const by = new Map<string, { accountId: string; debit: number; credit: number }>();
  for (const l of lines) {
    const side = toCents(l.debit) > 0 ? 'D' : 'C';
    const key = `${l.accountId}:${side}`;
    const cur = by.get(key) ?? { accountId: l.accountId, debit: 0, credit: 0 };
    cur.debit += toCents(l.debit);
    cur.credit += toCents(l.credit);
    by.set(key, cur);
  }
  return [...by.values()].filter((l) => l.debit > 0 || l.credit > 0).map((l) => ({ accountId: l.accountId, debit: fromCents(l.debit), credit: fromCents(l.credit) }));
}
/** Signed balance in the account's normal direction. */
export function normalBalance(type: LedgerAccountType, debit: number, credit: number): number {
  const d = toCents(debit) - toCents(credit);
  return fromCents(DEBIT_NORMAL[type] ? d : -d);
}

// ── Financial statements ─────────────────────────────────────────────────────

export interface AccountTotals {
  account: { id: string; code: string; name: string; type: LedgerAccountType };
  debit: number;
  credit: number;
}
export interface StatementLine {
  account: AccountTotals['account'];
  amount: number;
}
export interface StatementSection {
  lines: StatementLine[];
  total: number;
}
function section(rows: readonly AccountTotals[], type: LedgerAccountType): StatementSection {
  const lines = rows
    .filter((r) => r.account.type === type)
    .map((r) => ({ account: r.account, amount: normalBalance(type, r.debit, r.credit) }))
    .filter((l) => toCents(l.amount) !== 0);
  return { lines, total: fromCents(lines.reduce((t, l) => t + toCents(l.amount), 0)) };
}
export interface IncomeStatement {
  income: StatementSection;
  expenses: StatementSection;
  /** Income − expenses; negative means a loss. */
  net: number;
}
/** Profit and loss from the movements of one period. */
export function incomeStatement(rows: readonly AccountTotals[]): IncomeStatement {
  const income = section(rows, 'INCOME');
  const expenses = section(rows, 'EXPENSE');
  return { income, expenses, net: fromCents(toCents(income.total) - toCents(expenses.total)) };
}
export interface BalanceSheet {
  assets: StatementSection;
  liabilities: StatementSection;
  equity: StatementSection;
  /** Income − expenses not yet moved to equity by closing the books. */
  accumulatedSurplus: number;
  totalLiabilitiesAndEquity: number;
  balanced: boolean;
}
/** Lines that bring every income and expense account to zero and move the difference to equity. */
export function closingLines(rows: readonly AccountTotals[], equityAccountId: string): { lines: { accountId: string; debit: number; credit: number }[]; net: number } {
  let net = 0;
  const lines: { accountId: string; debit: number; credit: number }[] = [];
  for (const r of rows) {
    if (r.account.type !== 'INCOME' && r.account.type !== 'EXPENSE') continue;
    const cents = toCents(r.credit) - toCents(r.debit);
    if (!cents) continue;
    net += cents;
    lines.push({ accountId: r.account.id, debit: cents > 0 ? fromCents(cents) : 0, credit: cents < 0 ? fromCents(-cents) : 0 });
  }
  if (net) lines.push({ accountId: equityAccountId, debit: net < 0 ? fromCents(-net) : 0, credit: net > 0 ? fromCents(net) : 0 });
  return { lines, net: fromCents(net) };
}

/** Balance sheet from every movement up to a date. */
export function balanceSheet(rows: readonly AccountTotals[]): BalanceSheet {
  const assets = section(rows, 'ASSET');
  const liabilities = section(rows, 'LIABILITY');
  const equity = section(rows, 'EQUITY');
  const accumulatedSurplus = incomeStatement(rows).net;
  const total = toCents(liabilities.total) + toCents(equity.total) + toCents(accumulatedSurplus);
  return { assets, liabilities, equity, accumulatedSurplus, totalLiabilitiesAndEquity: fromCents(total), balanced: toCents(assets.total) === total };
}
