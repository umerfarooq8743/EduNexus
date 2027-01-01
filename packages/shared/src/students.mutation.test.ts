import { describe, expect, it } from 'vitest';
import { APPLICATION_TRANSITIONS, ATTENDANCE_STATUS_CODES, formatSequenceNumber } from './students.js';

// Cases added after mutation testing (Stryker) showed these rules could change without a failing test.

describe('admissions and registers', () => {
  it('allows exactly these application status changes', () => {
    expect(APPLICATION_TRANSITIONS).toEqual({
      SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'WAITLISTED', 'REJECTED', 'WITHDRAWN'],
      UNDER_REVIEW: ['APPROVED', 'WAITLISTED', 'REJECTED', 'WITHDRAWN'],
      WAITLISTED: ['APPROVED', 'REJECTED', 'WITHDRAWN'],
      APPROVED: ['ADMITTED', 'WITHDRAWN'],
      REJECTED: [],
      ADMITTED: [],
      WITHDRAWN: [],
    });
  });

  it('uses distinct register codes', () => {
    expect(ATTENDANCE_STATUS_CODES).toEqual({ PRESENT: 'P', ABSENT: 'A', LATE: 'L', HALF_DAY: 'H', LEAVE: 'LV', EXCUSED: 'E' });
  });

  it('numbers from 1, with a trimmed upper-case prefix', () => {
    expect(formatSequenceNumber(' adm ', 2026, 1)).toBe('ADM-2026-0001');
    expect(() => formatSequenceNumber('ADM', 2026, 0)).toThrow('Sequence value must be a positive integer');
  });
});
