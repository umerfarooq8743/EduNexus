import { describe, expect, it } from 'vitest';
import { computePayslip, monthRange, overlap, UNPAID_DAYS_LINE, unpaidWeight, weekdayOf, workingDates } from './hr.js';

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
