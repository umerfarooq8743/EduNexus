import { describe, expect, it } from 'vitest';
import {
  accountForMethod,
  closingLines,
  compactLines,
  computeVoucherLines,
  journalProblem,
  lateFeeDue,
  PERIOD_PATTERN,
  toCents,
  voucherStatusFor,
  voucherTotal,
  type AccountTotals,
} from './finance.js';

// Cases added after mutation testing (Stryker) showed these money rules could change without a failing test.

const none = { thisYear: new Set<string>(), ever: new Set<string>() };
const item = (feeHeadId: string, amount: number, frequency: 'MONTHLY' | 'ANNUAL' | 'ONE_TIME' = 'MONTHLY') => ({ feeHeadId, feeHeadName: feeHeadId, amount, frequency });

describe('money helpers', () => {
  it('posts cash to the cash drawer and every other method to the bank', () => {
    expect(accountForMethod('CASH')).toBe('CASH');
    for (const m of ['BANK_TRANSFER', 'CHEQUE', 'CARD', 'ONLINE'] as const) expect(accountForMethod(m)).toBe('BANK');
  });

  it('reads decimal strings from the database and refuses non-numbers', () => {
    expect(toCents('1234.565')).toBe(123457);
    expect(toCents('-0.005')).toBe(-1);
    expect(() => toCents('abc')).toThrow('Not a number: abc');
    expect(() => toCents(Number.NaN)).toThrow(RangeError);
  });

  it('accepts only whole YYYY-MM billing periods', () => {
    for (const ok of ['2026-01', '2026-09', '2026-10', '2026-12']) expect(PERIOD_PATTERN.test(ok)).toBe(true);
    for (const bad of ['2026-00', '2026-13', '2026-1', '26-01', 'x2026-01', '2026-01x', 'abcd-01', '2026-20']) expect(PERIOD_PATTERN.test(bad)).toBe(false);
  });

  it('adds the late fee to the voucher total', () => {
    expect(voucherTotal({ netAmount: 1000.1, fineAmount: 250.2 })).toBe(1250.3);
  });
});

describe('voucher lines', () => {
  it('bills an annual head once per year and skips it only when billed this year', () => {
    const items = [item('annual', 500, 'ANNUAL'), item('tuition', 1000)];
    expect(computeVoucherLines(items, [], { thisYear: new Set(['annual']), ever: new Set(['annual']) }).net).toBe(1000);
    // Billed in an earlier year only: due again.
    expect(computeVoucherLines(items, [], { thisYear: new Set(), ever: new Set(['annual']) }).net).toBe(1500);
    // Another head billed this year doesn't stop it.
    expect(computeVoucherLines(items, [], { thisYear: new Set(['tuition']), ever: new Set() }).net).toBe(1500);
  });

  it('leaves out heads with a zero amount', () => {
    const r = computeVoucherLines([item('free', 0), item('tuition', 1000)], [], none);
    expect(r.lines.map((l) => l.feeHeadId)).toEqual(['tuition']);
  });

  it('applies a head-specific concession only to its own head', () => {
    const r = computeVoucherLines([item('tuition', 1000), item('lab', 400)], [{ id: 'c', feeHeadId: 'lab', type: 'FIXED', value: 100 }], none);
    expect(r.lines.map((l) => l.net)).toEqual([1000, 300]);
    expect(r.concession).toBe(100);
  });

  it('stops applying concessions once a line is fully waived', () => {
    const r = computeVoucherLines(
      [item('tuition', 1000)],
      [
        { id: 'a', feeHeadId: null, type: 'PERCENTAGE', value: 100 },
        { id: 'b', feeHeadId: null, type: 'FIXED', value: 50 },
      ],
      none,
    );
    expect(r.lines[0]).toMatchObject({ amount: 1000, concession: 1000, net: 0 });
  });
});

describe('voucher status and late fee', () => {
  it('treats a fully waived voucher as paid and an unpaid one with a late fee as unpaid', () => {
    expect(voucherStatusFor({ netAmount: 0, fineAmount: 0, paidAmount: 0 })).toBe('PAID');
    // Only the late fee is due: still unpaid.
    expect(voucherStatusFor({ netAmount: 0, fineAmount: 500, paidAmount: 0 })).toBe('UNPAID');
    expect(voucherStatusFor({ netAmount: 500, fineAmount: -500, paidAmount: 0 })).toBe('PAID');
  });

  it('charges the late fee only after the due date, once, and only when there is one', () => {
    const v = { dueDate: '2026-03-10', lateFee: 500, fineAmount: 0 };
    expect(lateFeeDue(v, '2026-03-11')).toBe(500);
    expect(lateFeeDue(v, '2026-03-10')).toBe(0);
    expect(lateFeeDue({ ...v, fineAmount: 500 }, '2026-03-11')).toBe(0);
    expect(lateFeeDue({ ...v, lateFee: 0 }, '2026-03-11')).toBe(0);
  });
});

describe('journals', () => {
  it('refuses negative amounts on either side', () => {
    expect(journalProblem([{ accountId: 'a', debit: -100, credit: 0 }, { accountId: 'b', debit: 0, credit: -100 }])).toBe('Amounts cannot be negative.');
    expect(journalProblem([{ accountId: 'a', debit: 100, credit: 0 }, { accountId: 'b', debit: 0, credit: -5 }])).toBe('Amounts cannot be negative.');
    expect(journalProblem([{ accountId: 'a', debit: -5, credit: 10 }, { accountId: 'b', debit: 5, credit: 0 }])).toBe('Amounts cannot be negative.');
  });

  it('merges lines per account and side, keeping debits and credits apart', () => {
    const merged = compactLines([
      { accountId: 'cash', debit: 100, credit: 0 },
      { accountId: 'cash', debit: 50, credit: 0 },
      { accountId: 'cash', debit: 0, credit: 30 },
      { accountId: 'income', debit: 0, credit: 120 },
      { accountId: 'income', debit: 0, credit: 0 },
    ]);
    expect(merged).toEqual([
      { accountId: 'cash', debit: 150, credit: 0 },
      { accountId: 'cash', debit: 0, credit: 30 },
      { accountId: 'income', debit: 0, credit: 120 },
    ]);
  });
});

describe('closing the books', () => {
  const acc = (id: string, type: AccountTotals['account']['type'], debit: number, credit: number): AccountTotals => ({ account: { id, code: id, name: id, type }, debit, credit });

  it('brings income and expenses to zero and moves a profit to equity as a credit', () => {
    const { lines, net } = closingLines([acc('fees', 'INCOME', 0, 1000), acc('salaries', 'EXPENSE', 600, 0), acc('cash', 'ASSET', 1000, 600)], 'equity');
    expect(net).toBe(400);
    expect(lines).toEqual([
      { accountId: 'fees', debit: 1000, credit: 0 },
      { accountId: 'salaries', debit: 0, credit: 600 },
      { accountId: 'equity', debit: 0, credit: 400 },
    ]);
  });

  it('moves a loss to equity as a debit', () => {
    const { lines, net } = closingLines([acc('fees', 'INCOME', 0, 100), acc('rent', 'EXPENSE', 250, 0)], 'equity');
    expect(net).toBe(-150);
    expect(lines.at(-1)).toEqual({ accountId: 'equity', debit: 150, credit: 0 });
  });
});
