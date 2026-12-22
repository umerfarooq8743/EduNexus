import { describe, expect, it } from 'vitest';
import { daysLate, lateFine } from './library.js';

describe('library fines', () => {
  it('counts calendar days past the due date only', () => {
    expect(daysLate('2026-03-10', '2026-03-10')).toBe(0);
    expect(daysLate('2026-03-10', '2026-03-01')).toBe(0);
    expect(daysLate('2026-02-27', '2026-03-02')).toBe(3);
  });
  it('charges the daily rate without rounding drift', () => {
    expect(lateFine('2026-02-27', '2026-03-02', 0.1)).toBe(0.3);
    expect(lateFine('2026-03-10', '2026-03-10', 10)).toBe(0);
  });
});
