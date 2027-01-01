import { describe, expect, it } from 'vitest';
import { depreciationForPeriod, depreciationOn, depreciationSchedule, orderStatusAfterReceipt, orderValue, wholeMonthsBetween } from './inventory.js';

const line = (quantity: number, unitPrice: number, received = 0) => ({ quantity, unitPrice, received });

describe('purchase orders', () => {
  it('values orders without rounding drift', () => {
    expect(orderValue([line(3, 0.1), line(2.5, 19.99)])).toBe(50.28);
    expect(orderValue([line(3, 0.1, 1), line(2.5, 19.99, 0)], 'received')).toBe(0.1);
  });
  it('knows how much of an order has arrived', () => {
    expect(orderStatusAfterReceipt([line(5, 1), line(2, 1)])).toBe('APPROVED');
    expect(orderStatusAfterReceipt([line(5, 1, 5), line(2, 1)])).toBe('PARTIALLY_RECEIVED');
    expect(orderStatusAfterReceipt([line(5, 1, 5), line(2, 1, 2)])).toBe('RECEIVED');
  });
});

describe('straight-line depreciation', () => {
  const laptop = { cost: 120_000, salvageValue: 12_000, usefulLifeMonths: 36, startDate: '2026-01-15' };

  it('counts whole months, including month ends', () => {
    expect(wholeMonthsBetween('2026-01-15', '2026-01-15')).toBe(0);
    expect(wholeMonthsBetween('2026-01-15', '2026-02-14')).toBe(0);
    expect(wholeMonthsBetween('2026-01-15', '2026-02-15')).toBe(1);
    expect(wholeMonthsBetween('2026-01-31', '2026-02-27')).toBe(0);
    expect(wholeMonthsBetween('2026-01-31', '2026-02-28')).toBe(1);
    expect(wholeMonthsBetween('2028-01-31', '2028-02-29')).toBe(1);
    expect(wholeMonthsBetween('2026-03-10', '2027-03-09')).toBe(11);
    expect(wholeMonthsBetween('2026-03-10', '2025-12-01')).toBe(0);
  });

  it('charges (cost − salvage) ÷ life each month', () => {
    expect(depreciationOn(laptop, '2026-01-14')).toEqual({ months: 0, monthly: 3000, accumulated: 0, bookValue: 120_000, fullyDepreciated: false });
    expect(depreciationOn(laptop, '2026-07-15')).toMatchObject({ months: 6, accumulated: 18_000, bookValue: 102_000 });
  });

  it('never goes below the salvage value', () => {
    expect(depreciationOn(laptop, '2029-01-15')).toEqual({ months: 36, monthly: 3000, accumulated: 108_000, bookValue: 12_000, fullyDepreciated: true });
    expect(depreciationOn(laptop, '2040-01-01').bookValue).toBe(12_000);
    // A salvage above cost (bad data) leaves nothing to depreciate.
    expect(depreciationOn({ ...laptop, salvageValue: 200_000 }, '2030-01-01')).toMatchObject({ accumulated: 0, bookValue: 120_000 });
  });

  it('rounds from the total so cents never drift', () => {
    const chair = { cost: 1000, salvageValue: 0, usefulLifeMonths: 7, startDate: '2026-01-01' };
    expect(depreciationOn(chair, '2026-02-01')).toMatchObject({ monthly: 142.86, accumulated: 142.86 });
    expect(depreciationOn(chair, '2026-04-01')).toMatchObject({ accumulated: 428.57, bookValue: 571.43 });
    expect(depreciationOn(chair, '2026-08-01')).toMatchObject({ accumulated: 1000, bookValue: 0, fullyDepreciated: true });
  });

  it('stops at disposal', () => {
    const sold = { ...laptop, disposedOn: '2026-04-20' };
    expect(depreciationOn(sold, '2027-12-31')).toMatchObject({ months: 3, accumulated: 9000, bookValue: 111_000, fullyDepreciated: false });
    expect(depreciationForPeriod(sold, '2027-01-01', '2027-12-31')).toBe(0);
  });

  it('gives the charge for a period', () => {
    expect(depreciationForPeriod(laptop, '2026-01-01', '2026-12-31')).toBe(33_000); // Feb–Dec 15th: 11 months
    expect(depreciationForPeriod(laptop, '2027-01-01', '2027-12-31')).toBe(36_000);
    expect(depreciationForPeriod(laptop, '2028-01-01', '2028-12-31')).toBe(36_000);
    expect(depreciationForPeriod(laptop, '2029-01-01', '2029-12-31')).toBe(3000);
    expect(depreciationForPeriod(laptop, '2026-05-01', '2026-04-01')).toBe(0);
  });

  it('builds a yearly schedule that ends at the salvage value or the disposal', () => {
    const rows = depreciationSchedule(laptop);
    expect(rows.map((r) => [r.year, r.months, r.depreciation, r.closing])).toEqual([
      [2026, 11, 33_000, 87_000],
      [2027, 12, 36_000, 51_000],
      [2028, 12, 36_000, 15_000],
      [2029, 1, 3000, 12_000],
    ]);
    expect(rows[0]).toMatchObject({ opening: 120_000, accumulated: 33_000 });
    expect(rows.reduce((s, r) => s + r.depreciation, 0)).toBe(108_000);
    const sold = depreciationSchedule({ ...laptop, disposedOn: '2027-03-01' });
    expect(sold.map((r) => [r.year, r.months, r.closing])).toEqual([
      [2026, 11, 87_000],
      [2027, 2, 81_000],
    ]);
  });
});
