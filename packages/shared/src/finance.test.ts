import { describe, expect, it } from 'vitest';
import {
  balanceSheet,
  closingLines,
  compactLines,
  computeVoucherLines,
  incomeStatement,
  journalProblem,
  lateFeeDue,
  normalBalance,
  periodLabel,
  toCents,
  voucherBalance,
  voucherStatusFor,
  type AccountTotals,
  type StructureItemInput,
} from './finance.js';

const items: StructureItemInput[] = [
  { feeHeadId: 'tuition', feeHeadName: 'Tuition fee', amount: 4500, frequency: 'MONTHLY' },
  { feeHeadId: 'annual', feeHeadName: 'Annual charges', amount: 6000, frequency: 'ANNUAL' },
  { feeHeadId: 'admission', feeHeadName: 'Admission fee', amount: 10000, frequency: 'ONE_TIME' },
];
const none = { thisYear: new Set<string>(), ever: new Set<string>() };

describe('money', () => {
  it('converts to cents without float drift', () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents('1234.565')).toBe(123457);
    expect(toCents(-2.005)).toBe(-201);
    expect(() => toCents('abc')).toThrow();
  });
  it('labels periods', () => {
    expect(periodLabel('2026-12')).toBe('December 2026');
  });
});

describe('computeVoucherLines', () => {
  it('bills every head on the first voucher', () => {
    const r = computeVoucherLines(items, [], none);
    expect(r.lines.map((l) => l.feeHeadId)).toEqual(['tuition', 'annual', 'admission']);
    expect(r).toMatchObject({ gross: 20500, concession: 0, net: 20500 });
  });
  it('skips annual heads already billed this year and one-time heads ever billed', () => {
    const r = computeVoucherLines(items, [], { thisYear: new Set(['annual']), ever: new Set(['annual', 'admission']) });
    expect(r.lines.map((l) => l.feeHeadId)).toEqual(['tuition']);
    expect(r.net).toBe(4500);
  });
  it('bills annual heads again in a new year but never repeats one-time heads', () => {
    const r = computeVoucherLines(items, [], { thisYear: new Set(), ever: new Set(['annual', 'admission']) });
    expect(r.lines.map((l) => l.feeHeadId)).toEqual(['tuition', 'annual']);
  });
  it('applies a percentage concession to one head, rounded to the cent', () => {
    const r = computeVoucherLines([{ feeHeadId: 't', feeHeadName: 'T', amount: 3333.33, frequency: 'MONTHLY' }], [{ id: 'c', feeHeadId: 't', type: 'PERCENTAGE', value: 15 }], none);
    expect(r.lines[0]).toMatchObject({ amount: 3333.33, concession: 500, net: 2833.33 });
  });
  it('applies all-head concessions to every line and caps fixed amounts at the line', () => {
    const r = computeVoucherLines(items, [{ id: 'c', feeHeadId: null, type: 'FIXED', value: 5000 }], none);
    expect(r.lines.map((l) => l.concession)).toEqual([4500, 5000, 5000]);
    expect(r).toMatchObject({ gross: 20500, concession: 14500, net: 6000 });
  });
  it('stacks concessions in order without going below zero', () => {
    const r = computeVoucherLines(
      [items[0]!],
      [
        { id: 'a', feeHeadId: 'tuition', type: 'PERCENTAGE', value: 50 },
        { id: 'b', feeHeadId: null, type: 'FIXED', value: 3000 },
      ],
      none,
    );
    expect(r.lines[0]).toMatchObject({ concession: 4500, net: 0 });
  });
  it('keeps a full scholarship line at zero net', () => {
    const r = computeVoucherLines([items[0]!], [{ id: 'a', feeHeadId: null, type: 'PERCENTAGE', value: 100 }], none);
    expect(r).toMatchObject({ gross: 4500, concession: 4500, net: 0 });
  });
});

describe('voucher status and balance', () => {
  it('derives status from amounts', () => {
    expect(voucherStatusFor({ netAmount: 100, fineAmount: 0, paidAmount: 0 })).toBe('UNPAID');
    expect(voucherStatusFor({ netAmount: 100, fineAmount: 0, paidAmount: 40 })).toBe('PARTIALLY_PAID');
    expect(voucherStatusFor({ netAmount: 100, fineAmount: 20, paidAmount: 100 })).toBe('PARTIALLY_PAID');
    expect(voucherStatusFor({ netAmount: 100, fineAmount: 20, paidAmount: 120 })).toBe('PAID');
    expect(voucherStatusFor({ netAmount: 0, fineAmount: 0, paidAmount: 0 })).toBe('PAID');
    expect(voucherBalance({ netAmount: 100.1, fineAmount: 0.2, paidAmount: 0.3 })).toBe(100);
  });
  it('charges the late fee once, only after the due date', () => {
    const v = { dueDate: '2026-12-10', lateFee: 200, fineAmount: 0 };
    expect(lateFeeDue(v, '2026-12-10')).toBe(0);
    expect(lateFeeDue(v, '2026-12-11')).toBe(200);
    expect(lateFeeDue({ ...v, fineAmount: 200 }, '2026-12-20')).toBe(0);
    expect(lateFeeDue({ ...v, lateFee: 0 }, '2026-12-20')).toBe(0);
  });
});

describe('journals', () => {
  it('requires balanced, one-sided lines', () => {
    expect(journalProblem([{ accountId: 'a', debit: 100, credit: 0 }])).toMatch(/two lines/);
    expect(journalProblem([{ accountId: 'a', debit: 100, credit: 0 }, { accountId: 'b', debit: 0, credit: 99.99 }])).toMatch(/must be equal/);
    expect(journalProblem([{ accountId: 'a', debit: 100, credit: 100 }, { accountId: 'b', debit: 0, credit: 0 }])).toMatch(/either a debit or a credit/);
    expect(journalProblem([{ accountId: 'a', debit: 0.1, credit: 0 }, { accountId: 'a', debit: 0.2, credit: 0 }, { accountId: 'b', debit: 0, credit: 0.3 }])).toBeNull();
  });
  it('compacts lines per account and side', () => {
    expect(
      compactLines([
        { accountId: 'inc', debit: 0, credit: 100 },
        { accountId: 'inc', debit: 0, credit: 50.5 },
        { accountId: 'rec', debit: 150.5, credit: 0 },
        { accountId: 'x', debit: 0, credit: 0 },
      ]),
    ).toEqual([
      { accountId: 'inc', debit: 0, credit: 150.5 },
      { accountId: 'rec', debit: 150.5, credit: 0 },
    ]);
  });
  it('reports balances in the normal direction', () => {
    expect(normalBalance('ASSET', 500, 200)).toBe(300);
    expect(normalBalance('INCOME', 50, 300)).toBe(250);
  });
});

describe('financial statements', () => {
  const row = (code: string, type: AccountTotals['account']['type'], debit: number, credit: number): AccountTotals => ({ account: { id: code, code, name: code, type }, debit, credit });
  const rows = [
    row('1000', 'ASSET', 900.1, 300.05),
    row('2000', 'LIABILITY', 0, 100),
    row('3000', 'EQUITY', 0, 200),
    row('4000', 'INCOME', 0, 500.1),
    row('5000', 'EXPENSE', 200.05, 0),
    row('5900', 'EXPENSE', 10, 10),
  ];

  it('profit and loss: income minus expenses, without zero accounts', () => {
    const p = incomeStatement(rows);
    expect(p).toMatchObject({ income: { total: 500.1 }, expenses: { total: 200.05 }, net: 300.05 });
    expect(p.expenses.lines.map((l) => l.account.code)).toEqual(['5000']);
    expect(incomeStatement([row('5000', 'EXPENSE', 50, 0)]).net).toBe(-50);
  });

  it('balance sheet: assets equal liabilities, equity and the accumulated surplus', () => {
    expect(balanceSheet(rows)).toMatchObject({ assets: { total: 600.05 }, liabilities: { total: 100 }, equity: { total: 200 }, accumulatedSurplus: 300.05, totalLiabilitiesAndEquity: 600.05, balanced: true });
    expect(balanceSheet([row('1000', 'ASSET', 5, 0)]).balanced).toBe(false);
  });
});

describe('closing the books', () => {
  const row = (id: string, type: 'INCOME' | 'EXPENSE' | 'ASSET', debit: number, credit: number) => ({ account: { id, code: id, name: id, type }, debit, credit });
  it('zeroes income and expenses and moves the difference to equity', () => {
    const r = closingLines([row('cash', 'ASSET', 70, 0), row('fees', 'INCOME', 0, 100.1), row('rent', 'EXPENSE', 30.1, 0), row('unused', 'INCOME', 5, 5)], 'equity');
    expect(r).toEqual({ net: 70, lines: [{ accountId: 'fees', debit: 100.1, credit: 0 }, { accountId: 'rent', debit: 0, credit: 30.1 }, { accountId: 'equity', debit: 0, credit: 70 }] });
  });
  it('debits equity for a loss and has nothing to do in an empty year', () => {
    expect(closingLines([row('rent', 'EXPENSE', 30, 0)], 'equity').lines.at(-1)).toEqual({ accountId: 'equity', debit: 30, credit: 0 });
    expect(closingLines([], 'equity')).toEqual({ net: 0, lines: [] });
  });
});
