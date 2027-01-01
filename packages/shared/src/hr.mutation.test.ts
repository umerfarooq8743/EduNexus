import { describe, expect, it } from 'vitest';
import { annualTax, computePayslip, INCOME_TAX_LINE, overlap, overtimePay, taxSlabsProblem, UNPAID_DAYS_LINE } from './hr.js';

// Cases added after mutation testing (Stryker) showed these payroll rules could change without a failing test.

describe('date ranges', () => {
  it('keeps the later start and the earlier end, and allows a one-day overlap', () => {
    expect(overlap({ startDate: '2026-03-05', endDate: '2026-04-10' }, { startDate: '2026-03-01', endDate: '2026-03-31' })).toEqual({ startDate: '2026-03-05', endDate: '2026-03-31' });
    expect(overlap({ startDate: '2026-02-20', endDate: '2026-03-02' }, { startDate: '2026-03-01', endDate: '2026-03-31' })).toEqual({ startDate: '2026-03-01', endDate: '2026-03-02' });
    expect(overlap({ startDate: '2026-03-31', endDate: '2026-04-02' }, { startDate: '2026-03-01', endDate: '2026-03-31' })).toEqual({ startDate: '2026-03-31', endDate: '2026-03-31' });
    expect(overlap({ startDate: '2026-04-01', endDate: '2026-04-02' }, { startDate: '2026-03-01', endDate: '2026-03-31' })).toBeNull();
  });
});

describe('tax slabs', () => {
  it('needs slabs and rates between 0% and 100%', () => {
    expect(taxSlabsProblem([])).toBe('Add at least one slab.');
    expect(taxSlabsProblem([{ from: 0, rate: -1 }])).toBe('Rates must be between 0% and 100%.');
    expect(taxSlabsProblem([{ from: 0, rate: 101 }])).toBe('Rates must be between 0% and 100%.');
    expect(taxSlabsProblem([{ from: 0, rate: 0 }, { from: 100, rate: 100 }])).toBeNull();
  });

  it('taxes nothing at exactly a slab start', () => {
    const slabs = [{ from: 0, rate: 0 }, { from: 600_000, rate: 10 }];
    expect(annualTax(600_000, slabs)).toBe(0);
    expect(annualTax(600_100, slabs)).toBe(10);
  });
});

describe('overtime', () => {
  it('pays nothing for zero hours or a month without working hours', () => {
    expect(overtimePay({ basic: 52_000, workingDays: 26, hours: 0, hoursPerDay: 8, multiplier: 1.5 })).toBe(0);
    expect(overtimePay({ basic: 52_000, workingDays: 0, hours: 5, hoursPerDay: 8, multiplier: 1.5 })).toBe(0);
    expect(overtimePay({ basic: 52_000, workingDays: 26, hours: 1, hoursPerDay: 8, multiplier: 1.5 })).toBe(375);
  });
});

describe('payslip', () => {
  it('skips zero allowances and names the overtime line with its hours', () => {
    const r = computePayslip({
      basic: 52_000,
      items: [{ name: 'Empty', type: 'EARNING', amount: 0 }, { name: 'House rent', type: 'EARNING', amount: 10_000 }],
      workingDays: 26,
      payableDays: 26,
      unpaidDays: 0,
      overtime: { hours: 2, hoursPerDay: 8, multiplier: 1.5 },
    });
    expect(r.lines).toEqual([
      { name: 'Basic salary', type: 'EARNING', amount: 52_000 },
      { name: 'House rent', type: 'EARNING', amount: 10_000 },
      { name: 'Overtime (2 h)', type: 'EARNING', amount: 750 },
    ]);
    expect(r.gross).toBe(62_750);
  });

  it('deducts nothing for unpaid days when the month has no working days', () => {
    const r = computePayslip({ basic: 30_000, items: [], workingDays: 0, payableDays: 0, unpaidDays: 0 });
    expect(r.unpaidDeduction).toBe(0);
    expect(r.net).toBe(30_000);
  });

  it('taxes only the pay actually earned in a month with unpaid days', () => {
    const slabs = [{ from: 0, rate: 10 }];
    const r = computePayslip({ basic: 100_000, items: [], workingDays: 20, payableDays: 20, unpaidDays: 5, taxSlabs: slabs });
    // 25% unpaid: 75,000 earned, taxed as 900,000 a year at 10% = 90,000 / 12 = 7,500.
    expect(r.unpaidDeduction).toBe(25_000);
    expect(r.incomeTax).toBe(7_500);
    expect(r.lines.map((l) => l.name)).toEqual(['Basic salary', UNPAID_DAYS_LINE, INCOME_TAX_LINE]);
    expect(r.net).toBe(67_500);
  });

  it('lists only loan instalments that could be taken', () => {
    const r = computePayslip({
      basic: 10_000,
      items: [{ name: 'Fixed', type: 'DEDUCTION', amount: 9_000 }],
      workingDays: 20,
      payableDays: 20,
      unpaidDays: 0,
      loans: [{ loanId: 'a', name: 'Loan A', amount: 600 }, { loanId: 'b', name: 'Loan B', amount: 600 }],
    });
    expect(r.loanDeductions).toEqual([{ loanId: 'a', amount: 600 }, { loanId: 'b', amount: 400 }]);
    const none = computePayslip({ basic: 1_000, items: [{ name: 'Fixed', type: 'DEDUCTION', amount: 1_000 }], workingDays: 20, payableDays: 20, unpaidDays: 0, loans: [{ loanId: 'a', name: 'Loan A', amount: 600 }] });
    expect(none.loanDeductions).toEqual([]);
    expect(none.net).toBe(0);
  });
});
