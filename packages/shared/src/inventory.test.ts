import { describe, expect, it } from 'vitest';
import { journalProblem } from './finance.js';
import { DEPRECIATION_RUN_STATUSES, DEPRECIATION_RUN_STATUS_LABELS, depreciationForPeriod, depreciationJournalLines, depreciationOn, depreciationSchedule, monthDepreciation, orderStatusAfterReceipt, orderValue, wholeMonthsBetween } from './inventory.js';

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

describe('posting a month of depreciation', () => {
  const laptop = { cost: 120_000, salvageValue: 12_000, usefulLifeMonths: 36, startDate: '2026-01-15' };
  const chair = { cost: 1000, salvageValue: 0, usefulLifeMonths: 7, startDate: '2026-01-01' };
  const months = (from: number, to: number) => Array.from({ length: (to - from + 1) * 12 }, (_, i) => `${from + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);

  it("charges each asset's month and totals in cents", () => {
    const feb = monthDepreciation([{ id: 'lap', asset: laptop }, { id: 'chair', asset: chair }], '2026-02');
    expect(feb).toEqual({ from: '2026-02-01', to: '2026-02-28', lines: [{ id: 'lap', amount: 3000 }, { id: 'chair', amount: 142.86 }], total: 3142.86 });
    expect(monthDepreciation([{ id: 'chair', asset: chair }], '2026-03')).toMatchObject({ lines: [{ id: 'chair', amount: 142.85 }], total: 142.85 });
  });

  it('leaves out assets with nothing to charge', () => {
    // Bought in the month: no whole month yet.
    expect(monthDepreciation([{ id: 'lap', asset: laptop }], '2026-01')).toEqual({ from: '2026-01-01', to: '2026-01-31', lines: [], total: 0 });
    // Not bought yet, and long after it is fully depreciated.
    expect(monthDepreciation([{ id: 'lap', asset: laptop }], '2025-12').lines).toEqual([]);
    expect(monthDepreciation([{ id: 'lap', asset: laptop }], '2030-06').lines).toEqual([]);
    // Disposed of on 20 April: April still charges the month that ended on the 15th, May charges nothing.
    const sold = { ...laptop, disposedOn: '2026-04-20' };
    expect(monthDepreciation([{ id: 'lap', asset: sold }], '2026-04').total).toBe(3000);
    expect(monthDepreciation([{ id: 'lap', asset: sold }], '2026-05').lines).toEqual([]);
  });

  it('adds up, month by month, to exactly cost minus salvage', () => {
    const all = months(2025, 2030).map((m) => monthDepreciation([{ id: 'lap', asset: laptop }, { id: 'chair', asset: chair }], m));
    expect(all.reduce((t, m) => t + Math.round(m.total * 100), 0) / 100).toBe(108_000 + 1000);
    // The last laptop month stops at the salvage value (Jan 2029 is month 36).
    expect(monthDepreciation([{ id: 'lap', asset: laptop }], '2029-01').total).toBe(3000);
    expect(monthDepreciation([{ id: 'lap', asset: laptop }], '2029-02').total).toBe(0);
    // Same as the register for the year.
    expect(months(2027, 2027).reduce((t, m) => t + monthDepreciation([{ id: 'lap', asset: laptop }], m).total, 0)).toBe(depreciationForPeriod(laptop, '2027-01-01', '2027-12-31'));
  });

  it('handles leap years and month ends', () => {
    const monthEnd = { cost: 1200, salvageValue: 0, usefulLifeMonths: 12, startDate: '2027-12-31' };
    expect(monthDepreciation([{ id: 'a', asset: monthEnd }], '2028-02')).toMatchObject({ to: '2028-02-29', total: 100 });
  });

  it('debits the expense and credits accumulated depreciation, balanced', () => {
    const lines = depreciationJournalLines(3142.86, { expense: 'exp', accumulated: 'acc' });
    expect(lines).toEqual([
      { accountId: 'exp', debit: 3142.86, credit: 0 },
      { accountId: 'acc', debit: 0, credit: 3142.86 },
    ]);
    expect(journalProblem(lines)).toBeNull();
  });

  it('labels every run status', () => {
    expect(DEPRECIATION_RUN_STATUSES.map((s) => DEPRECIATION_RUN_STATUS_LABELS[s])).toEqual(['Posted', 'Reversed']);
  });
});
