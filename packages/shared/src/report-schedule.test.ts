import { describe, expect, it } from 'vitest';
import { nextReportDate, rollReportFilters, zonedInstant } from './report-schedule.js';

describe('scheduled reports', () => {
  it('finds the next delivery date, never the same day', () => {
    // 2026-12-23 is a Wednesday.
    expect(nextReportDate('DAILY', null, '2026-12-23')).toBe('2026-12-24');
    expect(nextReportDate('WEEKLY', 3, '2026-12-23')).toBe('2026-12-30');
    expect(nextReportDate('WEEKLY', 7, '2026-12-23')).toBe('2026-12-27');
    expect(nextReportDate('MONTHLY', 1, '2026-12-23')).toBe('2027-01-01');
    expect(nextReportDate('MONTHLY', 28, '2026-02-01')).toBe('2026-02-28');
  });
  it('moves saved dates to the period that just ended', () => {
    const saved = { from: '2025-01-01', to: '2025-01-31', sectionId: 'x' };
    expect(rollReportFilters(saved, 'DAILY', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31', sectionId: 'x' });
    expect(rollReportFilters(saved, 'WEEKLY', '2026-12-28')).toMatchObject({ from: '2026-12-21', to: '2026-12-27' });
    expect(rollReportFilters(saved, 'MONTHLY', '2027-03-01')).toMatchObject({ from: '2027-02-01', to: '2027-02-28' });
    expect(rollReportFilters({ period: '2025-01' }, 'MONTHLY', '2027-01-05')).toEqual({ period: '2026-12' });
    expect(rollReportFilters({ status: 'UNPAID' }, 'MONTHLY', '2027-01-05')).toEqual({ status: 'UNPAID' });
  });
  it('converts local hours to instants, across clock changes', () => {
    expect(zonedInstant('2026-12-24', 6, 'Asia/Karachi').toISOString()).toBe('2026-12-24T01:00:00.000Z');
    expect(zonedInstant('2026-07-01', 6, 'Europe/London').toISOString()).toBe('2026-07-01T05:00:00.000Z');
    expect(zonedInstant('2026-03-29', 6, 'Europe/London').toISOString()).toBe('2026-03-29T05:00:00.000Z');
    expect(zonedInstant('2026-01-01', 6, 'UTC').toISOString()).toBe('2026-01-01T06:00:00.000Z');
  });
});
