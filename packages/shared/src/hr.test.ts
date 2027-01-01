import { describe, expect, it } from 'vitest';
import { annualTax, bonusLineName, carriedDays, computePayslip, encashmentLineName, encashmentPay, overtimePay, taxSlabsProblem, unpaidPart, monthRange, overlap, UNPAID_DAYS_LINE, unpaidWeight, weekdayOf, workingDates } from './hr.js';

const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;

describe('calendar helpers', () => {
  it('knows weekdays and month ranges', () => {
    expect(weekdayOf('2026-12-17')).toBe('THU');
    expect(weekdayOf('2026-12-20')).toBe('SUN');
    expect(monthRange('2026-02')).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(monthRange('2028-02').endDate).toBe('2028-02-29');
    expect(monthRange('2026-12').endDate).toBe('2026-12-31');
  });

  it('counts working dates without weekends and holidays', () => {
    const dec = workingDates(monthRange('2026-12'), MON_FRI, []);
    expect(dec).toHaveLength(23);
    const withHoliday = workingDates(monthRange('2026-12'), MON_FRI, [{ startDate: '2026-12-24', endDate: '2026-12-25' }]);
    expect(withHoliday).toHaveLength(21);
    expect(withHoliday).not.toContain('2026-12-25');
    // Six-day week
    expect(workingDates(monthRange('2026-12'), [...MON_FRI, 'SAT'], [])).toHaveLength(27);
  });

  it('intersects ranges', () => {
    const dec = monthRange('2026-12');
    expect(overlap({ startDate: '2026-11-28', endDate: '2026-12-03' }, dec)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-03' });
    expect(overlap({ startDate: '2026-11-01', endDate: '2026-11-30' }, dec)).toBeNull();
  });
});

describe('computePayslip', () => {
  const items = [
    { name: 'House rent', type: 'EARNING' as const, amount: 15000 },
    { name: 'Conveyance', type: 'EARNING' as const, amount: 5000 },
    { name: 'Provident fund', type: 'DEDUCTION' as const, amount: 3000 },
    { name: 'Income tax', type: 'DEDUCTION' as const, amount: 1250.5 },
  ];

  it('pays a full month', () => {
    const p = computePayslip({ basic: 60000, items, workingDays: 22, payableDays: 22, unpaidDays: 0 });
    expect(p).toMatchObject({ gross: 80000, deductions: 4250.5, net: 75749.5, unpaidDeduction: 0 });
    expect(p.lines.map((l) => l.name)).toEqual(['Basic salary', 'House rent', 'Conveyance', 'Provident fund', 'Income tax']);
  });

  it('deducts unpaid days pro rata, half days included', () => {
    // 80,000 × 1.5 / 22 = 5,454.545… → 5,454.55
    const p = computePayslip({ basic: 60000, items, workingDays: 22, payableDays: 22, unpaidDays: 1.5 });
    expect(p.unpaidDeduction).toBe(5454.55);
    expect(p.deductions).toBe(9705.05);
    expect(p.net).toBe(70294.95);
    expect(p.lines.find((l) => l.name === UNPAID_DAYS_LINE)?.amount).toBe(5454.55);
  });

  it('pays joiners and leavers for the days they were employed', () => {
    // Joined with 11 of 22 working days left: half the gross.
    const p = computePayslip({ basic: 60000, items: [], workingDays: 22, payableDays: 11, unpaidDays: 0 });
    expect(p).toMatchObject({ gross: 60000, unpaidDeduction: 30000, net: 30000 });
  });

  it('never pays a negative amount', () => {
    const p = computePayslip({ basic: 20000, items, workingDays: 20, payableDays: 20, unpaidDays: 20 });
    expect(p.net).toBe(0);
    expect(p.deductions).toBe(p.gross);
    // Fixed deductions are skipped once nothing is left.
    expect(p.lines.some((l) => l.name === 'Provident fund')).toBe(false);
  });

  it('caps a fixed deduction at what is left', () => {
    const p = computePayslip({ basic: 2000, items: [{ name: 'Loan', type: 'DEDUCTION', amount: 5000 }], workingDays: 20, payableDays: 20, unpaidDays: 0 });
    expect(p).toMatchObject({ gross: 2000, deductions: 2000, net: 0 });
  });

  it('weights attendance statuses', () => {
    expect(unpaidWeight('ABSENT')).toBe(1);
    expect(unpaidWeight('HALF_DAY')).toBe(0.5);
    expect(unpaidWeight('LATE')).toBe(0);
    expect(unpaidWeight('ON_LEAVE')).toBe(0);
  });
});

describe('payroll extras', () => {
  const slabs = [{ from: 0, rate: 0 }, { from: 600_000, rate: 5 }, { from: 1_200_000, rate: 15 }];
  const full = { workingDays: 20, payableDays: 20, unpaidDays: 0 };

  it('taxes each slab only on the pay inside it', () => {
    expect(annualTax(600_000, slabs)).toBe(0);
    expect(annualTax(1_200_000, slabs)).toBe(30_000);
    expect(annualTax(1_300_000, slabs)).toBe(45_000);
    expect(taxSlabsProblem(slabs)).toBeNull();
    expect(taxSlabsProblem([{ from: 100, rate: 5 }])).toMatch(/start at 0/);
    expect(taxSlabsProblem([{ from: 0, rate: 0 }, { from: 0, rate: 5 }])).toMatch(/above/);
  });

  it('replaces the fixed tax deduction, skips non-taxable allowances and taxes overtime once', () => {
    const items = [
      { name: 'House rent', type: 'EARNING', amount: 10_000 },
      { name: 'Medical', type: 'EARNING', amount: 5_000, isTaxable: false },
      { name: 'Fixed tax', type: 'DEDUCTION', amount: 3_000, isIncomeTax: true },
    ] as const;
    // 100,000 taxable a month = 1,200,000 a year = 30,000 tax = 2,500 a month.
    expect(computePayslip({ basic: 90_000, items, ...full, taxSlabs: slabs })).toMatchObject({ gross: 105_000, incomeTax: 2_500, deductions: 2_500 });
    // Overtime: 90,000 / (20 × 8) × 1.5 × 10 h = 8,437.50, all in the 15% slab.
    const r = computePayslip({ basic: 90_000, items, ...full, taxSlabs: slabs, overtime: { hours: 10, hoursPerDay: 8, multiplier: 1.5 } });
    expect(r).toMatchObject({ overtimePay: 8_437.5, gross: 113_437.5, incomeTax: 3_765.63 });
    // Without a table the fixed amount is used.
    expect(computePayslip({ basic: 90_000, items, ...full })).toMatchObject({ incomeTax: 0, deductions: 3_000 });
  });

  it('values encashed leave at basic ÷ working days per day, to the cent', () => {
    expect(encashmentPay({ basic: 90_000, workingDays: 20, days: 3 })).toBe(13_500);
    // 60,000 × 2.5 / 22 = 6,818.1818…
    expect(encashmentPay({ basic: 60_000, workingDays: 22, days: 2.5 })).toBe(6_818.18);
    expect(encashmentPay({ basic: 60_000, workingDays: 0, days: 2 })).toBe(0);
    expect(encashmentLineName('Annual leave', 1)).toBe('Leave encashment: Annual leave (1 day)');
    expect(encashmentLineName('Annual leave', 2.5)).toBe('Leave encashment: Annual leave (2.5 days)');
    expect(bonusLineName('x'.repeat(100))).toHaveLength(80);
  });

  it('adds one-off earnings after overtime, taxes only the taxable ones on top, and never cuts them for unpaid days', () => {
    const items = [
      { name: 'House rent', type: 'EARNING', amount: 10_000 },
      { name: 'Medical', type: 'EARNING', amount: 5_000, isTaxable: false },
      { name: 'Fixed tax', type: 'DEDUCTION', amount: 3_000, isIncomeTax: true },
    ] as const;
    const extras = [
      { name: 'Leave encashment: Annual (3 days)', amount: 13_500, isTaxable: true },
      { name: 'Bonus: Eid', amount: 5_000, isTaxable: false },
      { name: 'Bonus: zero', amount: 0, isTaxable: true },
    ];
    // Regular tax 2,500 a month; the taxable 13,500 falls in the 15% slab: + 2,025.
    const r = computePayslip({ basic: 90_000, items, ...full, taxSlabs: slabs, extras });
    expect(r).toMatchObject({ gross: 123_500, extrasPay: 18_500, incomeTax: 4_525, deductions: 4_525, net: 118_975 });
    expect(r.lines.map((l) => l.name)).toEqual(['Basic salary', 'House rent', 'Medical', 'Leave encashment: Annual (3 days)', 'Bonus: Eid', 'Income tax']);
    // Two unpaid days cost 2/20 of the regular 105,000 only.
    expect(computePayslip({ basic: 90_000, items, ...full, unpaidDays: 2, extras })).toMatchObject({ gross: 123_500, unpaidDeduction: 10_500, extrasPay: 18_500 });
  });

  it('does not cut overtime for unpaid days, and takes loans last from what is left', () => {
    const r = computePayslip({ basic: 20_000, items: [{ name: 'PF', type: 'DEDUCTION', amount: 500 }], workingDays: 20, payableDays: 20, unpaidDays: 20, overtime: { hours: 8, hoursPerDay: 8, multiplier: 1 }, loans: [{ loanId: 'a', name: 'Loan A', amount: 400 }, { loanId: 'b', name: 'Loan B', amount: 400 }] });
    expect(r).toMatchObject({ unpaidDeduction: 20_000, overtimePay: 1_000, net: 0, loanDeductions: [{ loanId: 'a', amount: 400 }, { loanId: 'b', amount: 100 }] });
    expect(overtimePay({ basic: 1, workingDays: 0, hours: 5, hoursPerDay: 8, multiplier: 1 })).toBe(0);
  });

  it('carries unused days up to the limit', () => {
    const type = { daysPerYear: 14, carryForwardDays: 5 };
    expect([0, 11.5, 14, 17].map((used) => carriedDays(type, used))).toEqual([5, 2.5, 0, 0]);
  });

  it('half-day leave: paid covers a half-day mark, unpaid costs half a day', () => {
    const paid = { isPaid: true, isHalfDay: true };
    const unpaid = { isPaid: false, isHalfDay: true };
    expect([unpaidPart('HALF_DAY', paid), unpaidPart('ABSENT', paid), unpaidPart(undefined, paid)]).toEqual([0, 0.5, 0]);
    expect([unpaidPart('HALF_DAY', unpaid), unpaidPart('PRESENT', unpaid), unpaidPart('ABSENT', unpaid)]).toEqual([0.5, 0.5, 1]);
    expect([unpaidPart('ON_LEAVE', { isPaid: false, isHalfDay: false }), unpaidPart('HALF_DAY', undefined)]).toEqual([1, 0.5]);
  });
});
