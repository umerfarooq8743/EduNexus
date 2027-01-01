import { describe, expect, it } from 'vitest';
import { incomeByAccount, journalProblem, reminderDueWindow } from './finance.js';
import { fromMinorUnits, toMinorUnits } from './online-payments.js';

describe('fee reminders', () => {
  it('overdue covers due dates before today; due soon covers today up to N days ahead', () => {
    expect(reminderDueWindow('OVERDUE', '2026-03-01')).toEqual({ from: null, to: '2026-02-28' });
    expect(reminderDueWindow('DUE_SOON', '2026-12-27', 7)).toEqual({ from: '2026-12-27', to: '2027-01-03' });
    expect(reminderDueWindow('DUE_SOON', '2028-02-28', 1)).toEqual({ from: '2028-02-28', to: '2028-02-29' });
  });
});

describe('income per fee head', () => {
  it('merges credits by account, sends unmapped lines to the default and keeps the total exact', () => {
    const lines = [
      { incomeAccountId: 'tuition', amount: 4500.1 },
      { incomeAccountId: null, amount: 6000 },
      { incomeAccountId: 'tuition', amount: 0.2 },
      { incomeAccountId: 'transport', amount: 1500.05 },
      { incomeAccountId: 'transport', amount: 0 },
    ];
    const credits = incomeByAccount(lines, 'fees');
    expect(credits).toEqual([
      { accountId: 'tuition', amount: 4500.3 },
      { accountId: 'fees', amount: 6000 },
      { accountId: 'transport', amount: 1500.05 },
    ]);
    // Dr receivable 12000.35 against the split credits balances to the cent.
    expect(journalProblem([{ accountId: 'recv', debit: 12000.35, credit: 0 }, ...credits.map((c) => ({ accountId: c.accountId, debit: 0, credit: c.amount }))])).toBeNull();
    expect(incomeByAccount([], 'fees')).toEqual([]);
  });
});

describe('provider amounts', () => {
  it('uses the currency’s minor units', () => {
    expect(toMinorUnits(4500.5, 'pkr')).toBe(450050);
    expect(toMinorUnits(0.1 + 0.2, 'USD')).toBe(30);
    expect(toMinorUnits(4500, 'JPY')).toBe(4500);
    expect(toMinorUnits(12.34, 'KWD')).toBe(12340);
    expect(() => toMinorUnits(10.5, 'JPY')).toThrow(/decimals/);
    expect(fromMinorUnits(450050, 'PKR')).toBe(4500.5);
    expect(fromMinorUnits(4500, 'jpy')).toBe(4500);
    expect(fromMinorUnits(12340, 'KWD')).toBe(12.34);
  });
});
