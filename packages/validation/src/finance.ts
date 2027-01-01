import { z } from 'zod';
import { CONCESSION_STATUSES, CONCESSION_TYPES, FEE_FREQUENCIES, FEE_REMINDER_KINDS, FEE_VOUCHER_STATUSES, LEDGER_ACCOUNT_TYPES, PAYMENT_METHODS, PAYOUT_STATUSES, PERIOD_PATTERN, journalProblem } from '@school/shared';
import { codeSchema, dateSchema, idSchema, listQuerySchema, optionalText, requiredText } from './common.js';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

/** Money: non-negative, at most two decimals, up to 99,999,999.99. */
export const moneySchema = z.coerce
  .number({ message: 'Enter an amount' })
  .min(0, 'Amount cannot be negative')
  .max(99_999_999.99, 'Amount is too large')
  .refine(twoDecimals, 'Use at most two decimals');
const positiveMoney = moneySchema.refine((v) => v > 0, 'Amount must be more than zero');

export const periodSchema = z.string().regex(PERIOD_PATTERN, 'Use a month like 2026-12');
const optionalId = idSchema.nullish().transform((v) => v ?? null);
const reason = (label: string) => requiredText(label, 500).refine((v) => v.length >= 5, `${label} must be at least 5 characters`);

// ── Fee heads ────────────────────────────────────────────────────────────────
export const feeHeadSchema = z.object({
  name: requiredText('Name', 80),
  code: codeSchema,
  description: optionalText(300),
  defaultFrequency: z.enum(FEE_FREQUENCIES).default('MONTHLY'),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  /** Income account its billed amounts are credited to; empty = the organization's fee income account. */
  incomeAccountId: optionalId,
});
export type FeeHeadInput = z.infer<typeof feeHeadSchema>;
export const updateFeeHeadSchema = feeHeadSchema.partial().extend({ isActive: z.boolean().optional(), incomeAccountId: idSchema.nullish() });
export type UpdateFeeHeadInput = z.infer<typeof updateFeeHeadSchema>;

// ── Fee structures ───────────────────────────────────────────────────────────
export const feeStructureItemSchema = z.object({
  feeHeadId: idSchema,
  amount: positiveMoney,
  frequency: z.enum(FEE_FREQUENCIES),
});
const structureFields = {
  name: requiredText('Name', 120),
  dueDay: z.coerce.number().int().min(1, 'Use a day from 1 to 28').max(28, 'Use a day from 1 to 28').default(10),
  lateFee: moneySchema.default(0),
  items: z
    .array(feeStructureItemSchema)
    .min(1, 'Add at least one fee')
    .max(30)
    .refine((items) => new Set(items.map((i) => i.feeHeadId)).size === items.length, 'Each fee head can appear only once'),
};
export const feeStructureSchema = z.object({ campusId: idSchema, academicYearId: idSchema, classId: idSchema, ...structureFields });
export type FeeStructureInput = z.infer<typeof feeStructureSchema>;
export const updateFeeStructureSchema = z.object(structureFields).partial().extend({ isActive: z.boolean().optional() });
export type UpdateFeeStructureInput = z.infer<typeof updateFeeStructureSchema>;
export const feeStructureListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), academicYearId: idSchema.optional(), classId: idSchema.optional() });
export type FeeStructureListQuery = z.infer<typeof feeStructureListQuerySchema>;

// ── Concessions ──────────────────────────────────────────────────────────────
export const concessionSchema = z
  .object({
    studentId: idSchema,
    academicYearId: idSchema,
    feeHeadId: optionalId,
    type: z.enum(CONCESSION_TYPES),
    value: positiveMoney,
    reason: reason('Reason'),
  })
  .refine((v) => v.type !== 'PERCENTAGE' || v.value <= 100, { message: 'A percentage cannot exceed 100', path: ['value'] });
export type ConcessionInput = z.infer<typeof concessionSchema>;
export const concessionDecisionSchema = z
  .object({ decision: z.enum(['APPROVED', 'REJECTED', 'REVOKED']), note: optionalText(500) })
  .refine((v) => v.decision === 'APPROVED' || (v.note ?? '').length >= 5, { message: 'Give a reason (at least 5 characters)', path: ['note'] });
export type ConcessionDecisionInput = z.infer<typeof concessionDecisionSchema>;
export const concessionListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  studentId: idSchema.optional(),
  status: z.enum(CONCESSION_STATUSES).optional(),
});
export type ConcessionListQuery = z.infer<typeof concessionListQuerySchema>;

// ── Vouchers ─────────────────────────────────────────────────────────────────
export const generateVouchersSchema = z
  .object({
    campusId: idSchema,
    classId: optionalId,
    sectionId: optionalId,
    period: periodSchema,
    issueDate: dateSchema,
    /** Leave empty to use each fee structure's due day in that month. */
    dueDate: dateSchema.nullish().transform((v) => v ?? null),
    dryRun: z.boolean().default(false),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.issueDate, { message: 'The due date must be on or after the issue date', path: ['dueDate'] });
export type GenerateVouchersInput = z.infer<typeof generateVouchersSchema>;
export const cancelVoucherSchema = z.object({ reason: reason('Reason') });
export type CancelVoucherInput = z.infer<typeof cancelVoucherSchema>;
export const voucherListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
  studentId: idSchema.optional(),
  period: periodSchema.optional(),
  status: z.enum(FEE_VOUCHER_STATUSES).optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type VoucherListQuery = z.infer<typeof voucherListQuerySchema>;

/** Remind guardians about unpaid vouchers of one campus. `dryRun` only counts who would be reached. */
export const feeRemindersSchema = z
  .object({
    campusId: idSchema,
    kind: z.enum(FEE_REMINDER_KINDS),
    dueWithinDays: z.coerce.number().int().min(1, 'Use 1 to 30 days').max(30, 'Use 1 to 30 days').optional(),
    dryRun: z.boolean().default(false),
  })
  .refine((v) => v.kind !== 'DUE_SOON' || v.dueWithinDays !== undefined, { message: 'Choose how many days ahead to look', path: ['dueWithinDays'] });
export type FeeRemindersInput = z.infer<typeof feeRemindersSchema>;

/** Vouchers of one month to print together. */
export const voucherPrintQuerySchema = z.object({
  campusId: idSchema.optional(),
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
  period: periodSchema,
  unpaid: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type VoucherPrintQuery = z.infer<typeof voucherPrintQuerySchema>;

// ── Payments ─────────────────────────────────────────────────────────────────
export const receivePaymentSchema = z
  .object({
    amount: positiveMoney,
    method: z.enum(PAYMENT_METHODS),
    reference: optionalText(80),
    paidOn: dateSchema,
    note: optionalText(300),
  })
  .refine((v) => v.method === 'CASH' || (v.reference ?? '').length > 0, { message: 'Enter the transaction, cheque or card reference', path: ['reference'] });
export type ReceivePaymentInput = z.infer<typeof receivePaymentSchema>;
export const reversePaymentSchema = z.object({ reason: reason('Reason') });
export type ReversePaymentInput = z.infer<typeof reversePaymentSchema>;
export const paymentListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

// ── Reports ──────────────────────────────────────────────────────────────────
export const feeSummaryQuerySchema = z
  .object({ campusId: idSchema.optional(), from: dateSchema, to: dateSchema })
  .refine((v) => v.to >= v.from, { message: 'The end date must be on or after the start date', path: ['to'] });
export type FeeSummaryQuery = z.infer<typeof feeSummaryQuerySchema>;
export const defaulterQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  classId: idSchema.optional(),
  sectionId: idSchema.optional(),
  minAmount: z.coerce.number().min(0).optional(),
});
export type DefaulterQuery = z.infer<typeof defaulterQuerySchema>;

// ── Accounting ───────────────────────────────────────────────────────────────
export const ledgerAccountSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{3,6}$/, 'Use a 3–6 digit account code'),
  name: requiredText('Name', 120),
  type: z.enum(LEDGER_ACCOUNT_TYPES),
  description: optionalText(300),
});
export type LedgerAccountInput = z.infer<typeof ledgerAccountSchema>;
export const updateLedgerAccountSchema = ledgerAccountSchema.omit({ type: true, code: true }).partial().extend({ isActive: z.boolean().optional() });
export type UpdateLedgerAccountInput = z.infer<typeof updateLedgerAccountSchema>;

export const journalSchema = z
  .object({
    campusId: optionalId,
    entryDate: dateSchema,
    memo: requiredText('Description', 300),
    lines: z
      .array(z.object({ accountId: idSchema, debit: moneySchema.default(0), credit: moneySchema.default(0), note: optionalText(200) }))
      .min(2)
      .max(50),
  })
  .superRefine((v, ctx) => {
    const problem = journalProblem(v.lines);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['lines'] });
  });
export type JournalInput = z.infer<typeof journalSchema>;
export const reverseJournalSchema = z.object({ reason: reason('Reason'), entryDate: dateSchema });
export type ReverseJournalInput = z.infer<typeof reverseJournalSchema>;
export const journalListQuerySchema = listQuerySchema.extend({
  campusId: idSchema.optional(),
  accountId: idSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});
export type JournalListQuery = z.infer<typeof journalListQuerySchema>;
export const trialBalanceQuerySchema = z.object({ campusId: idSchema.optional(), asOf: dateSchema });
export type TrialBalanceQuery = z.infer<typeof trialBalanceQuerySchema>;
/** A period for the profit and loss statement. */
export const incomeStatementQuerySchema = feeSummaryQuerySchema;
export type IncomeStatementQuery = z.infer<typeof incomeStatementQuerySchema>;

// ── Expenses and refunds ─────────────────────────────────────────────────────
export const expenseSchema = z.object({
  campusId: idSchema,
  accountId: idSchema,
  payee: requiredText('Payee', 120),
  description: requiredText('Description', 300),
  billReference: optionalText(80),
  expenseDate: dateSchema,
  amount: positiveMoney,
});
export type ExpenseInput = z.infer<typeof expenseSchema>;
export const refundSchema = z.object({ amount: positiveMoney, reason: reason('Reason') });
export type RefundInput = z.infer<typeof refundSchema>;
export const payoutDecisionSchema = z
  .object({ decision: z.enum(['APPROVED', 'REJECTED']), note: optionalText(500) })
  .refine((v) => v.decision === 'APPROVED' || (v.note ?? '').length >= 5, { message: 'Give a reason (at least 5 characters)', path: ['note'] });
export type PayoutDecisionInput = z.infer<typeof payoutDecisionSchema>;
export const payoutPaymentSchema = z
  .object({ method: z.enum(PAYMENT_METHODS), reference: optionalText(80), paidOn: dateSchema })
  .refine((v) => v.method === 'CASH' || (v.reference ?? '').length > 0, { message: 'Enter the transaction, cheque or card reference', path: ['reference'] });
export type PayoutPaymentInput = z.infer<typeof payoutPaymentSchema>;
export const payoutReversalSchema = z.object({ reason: reason('Reason') });
export type PayoutReversalInput = z.infer<typeof payoutReversalSchema>;
export const payoutListQuerySchema = listQuerySchema.extend({ campusId: idSchema.optional(), status: z.enum(PAYOUT_STATUSES).optional() });
export type PayoutListQuery = z.infer<typeof payoutListQuerySchema>;

// ── Closing the books ────────────────────────────────────────────────────────
export const closeBooksSchema = z.object({ throughDate: dateSchema });
export type CloseBooksInput = z.infer<typeof closeBooksSchema>;
export const reopenBooksSchema = z.object({ reason: reason('Reason') });
export type ReopenBooksInput = z.infer<typeof reopenBooksSchema>;
