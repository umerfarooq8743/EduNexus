import { describe, expect, it } from 'vitest';
import {
  concessionDecisionSchema,
  concessionSchema,
  feeHeadSchema,
  feeRemindersSchema,
  feeStructureSchema,
  generateVouchersSchema,
  journalSchema,
  moneySchema,
  receivePaymentSchema,
  updateFeeHeadSchema,
} from './finance.js';

const id = (n: number) => `0190f0a0-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('finance validation', () => {
  it('accepts money with at most two decimals', () => {
    expect(moneySchema.parse('1250.50')).toBe(1250.5);
    expect(moneySchema.safeParse(10.005).success).toBe(false);
    expect(moneySchema.safeParse(-1).success).toBe(false);
  });

  it('requires unique fee heads in a structure and a valid due day', () => {
    const base = { campusId: id(1), academicYearId: id(2), classId: id(3), name: 'Grade 5 fees', items: [{ feeHeadId: id(4), amount: 4500, frequency: 'MONTHLY' }] };
    expect(feeStructureSchema.parse(base)).toMatchObject({ dueDay: 10, lateFee: 0 });
    expect(feeStructureSchema.safeParse({ ...base, items: [...base.items, { feeHeadId: id(4), amount: 100, frequency: 'ANNUAL' }] }).success).toBe(false);
    expect(feeStructureSchema.safeParse({ ...base, dueDay: 31 }).success).toBe(false);
    expect(feeStructureSchema.safeParse({ ...base, items: [] }).success).toBe(false);
  });

  it('caps percentage concessions at 100 and requires a reason', () => {
    const base = { studentId: id(1), academicYearId: id(2), type: 'PERCENTAGE', value: 50, reason: 'Sibling discount' };
    expect(concessionSchema.parse(base).feeHeadId).toBeNull();
    expect(concessionSchema.safeParse({ ...base, value: 120 }).success).toBe(false);
    expect(concessionSchema.safeParse({ ...base, type: 'FIXED', value: 120 }).success).toBe(true);
    expect(concessionSchema.safeParse({ ...base, reason: 'no' }).success).toBe(false);
    expect(concessionDecisionSchema.safeParse({ decision: 'REJECTED' }).success).toBe(false);
    expect(concessionDecisionSchema.safeParse({ decision: 'APPROVED' }).success).toBe(true);
  });

  it('validates voucher generation periods and dates', () => {
    const base = { campusId: id(1), period: '2026-12', issueDate: '2026-12-01', dueDate: '2026-12-10' };
    expect(generateVouchersSchema.parse(base)).toMatchObject({ classId: null, sectionId: null, dryRun: false });
    expect(generateVouchersSchema.parse({ ...base, dueDate: undefined }).dueDate).toBeNull();
    expect(generateVouchersSchema.safeParse({ ...base, period: '2026-13' }).success).toBe(false);
    expect(generateVouchersSchema.safeParse({ ...base, dueDate: '2026-11-30' }).success).toBe(false);
  });

  it('needs a reference for non-cash payments', () => {
    const base = { amount: 1000, method: 'CASH', paidOn: '2026-12-05' };
    expect(receivePaymentSchema.safeParse(base).success).toBe(true);
    expect(receivePaymentSchema.safeParse({ ...base, method: 'CHEQUE' }).success).toBe(false);
    expect(receivePaymentSchema.safeParse({ ...base, method: 'CHEQUE', reference: 'CHQ-118' }).success).toBe(true);
    expect(receivePaymentSchema.safeParse({ ...base, amount: 0 }).success).toBe(false);
  });

  it('rejects unbalanced manual journals', () => {
    const base = { entryDate: '2026-12-05', memo: 'Opening balance', lines: [{ accountId: id(1), debit: 500 }, { accountId: id(2), credit: 500 }] };
    expect(journalSchema.safeParse(base).success).toBe(true);
    const bad = journalSchema.safeParse({ ...base, lines: [{ accountId: id(1), debit: 500 }, { accountId: id(2), credit: 400 }] });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toMatch(/must be equal/);
  });

  it('fee reminders: due soon needs 1 to 30 days ahead', () => {
    const base = { campusId: id(1), kind: 'OVERDUE' };
    expect(feeRemindersSchema.parse(base)).toMatchObject({ dryRun: false });
    expect(feeRemindersSchema.safeParse({ ...base, kind: 'DUE_SOON' }).success).toBe(false);
    expect(feeRemindersSchema.safeParse({ ...base, kind: 'DUE_SOON', dueWithinDays: 31 }).success).toBe(false);
    expect(feeRemindersSchema.safeParse({ ...base, kind: 'DUE_SOON', dueWithinDays: 7, dryRun: true }).success).toBe(true);
    expect(feeRemindersSchema.safeParse({ ...base, kind: 'LATER' }).success).toBe(false);
  });

  it('fee heads: the income account is optional and can be cleared on update', () => {
    expect(feeHeadSchema.parse({ name: 'Tuition', code: 'tui' }).incomeAccountId).toBeNull();
    expect(feeHeadSchema.parse({ name: 'Tuition', code: 'tui', incomeAccountId: id(4) }).incomeAccountId).toBe(id(4));
    expect(updateFeeHeadSchema.parse({ name: 'Tuition' }).incomeAccountId).toBeUndefined();
    expect(updateFeeHeadSchema.parse({ incomeAccountId: null }).incomeAccountId).toBeNull();
  });
});
