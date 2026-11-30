import { describe, expect, it } from 'vitest';
import {
  APPLICATION_STATUSES,
  APPLICATION_TRANSITIONS,
  canTransitionApplication,
  formatSequenceNumber,
  summarizeAttendance,
} from './students.js';
import { getSystemRoleTemplate, SYSTEM_ROLE_TEMPLATES } from './roles.js';

describe('summarizeAttendance', () => {
  it('returns null percentage when nothing is countable', () => {
    expect(summarizeAttendance({})).toEqual({ countable: 0, attended: 0, percentage: null, total: 0 });
    expect(summarizeAttendance({ EXCUSED: 3 })).toEqual({ countable: 0, attended: 0, percentage: null, total: 3 });
  });
  it('counts present and late fully, half day as half', () => {
    expect(summarizeAttendance({ PRESENT: 8, LATE: 1, HALF_DAY: 2, ABSENT: 1 })).toEqual({
      countable: 12,
      attended: 10,
      percentage: 83.33,
      total: 12,
    });
  });
  it('treats leave as not attended and excludes excused', () => {
    expect(summarizeAttendance({ PRESENT: 9, LEAVE: 1, EXCUSED: 5 }).percentage).toBe(90);
    expect(summarizeAttendance({ ABSENT: 2 }).percentage).toBe(0);
    expect(summarizeAttendance({ PRESENT: 4 }).percentage).toBe(100);
  });
  it('ignores negative or missing counts', () => {
    expect(summarizeAttendance({ PRESENT: -3, ABSENT: 1 }).percentage).toBe(0);
  });
  it('rounds to two decimals', () => {
    expect(summarizeAttendance({ PRESENT: 2, ABSENT: 1 }).percentage).toBe(66.67);
    expect(summarizeAttendance({ PRESENT: 1, ABSENT: 2 }).percentage).toBe(33.33);
  });
});

describe('application transitions', () => {
  it('only allows defined transitions', () => {
    expect(canTransitionApplication('SUBMITTED', 'APPROVED')).toBe(true);
    expect(canTransitionApplication('APPROVED', 'ADMITTED')).toBe(true);
    expect(canTransitionApplication('SUBMITTED', 'ADMITTED')).toBe(false);
    expect(canTransitionApplication('REJECTED', 'APPROVED')).toBe(false);
    expect(canTransitionApplication('ADMITTED', 'WITHDRAWN')).toBe(false);
  });
  it('has terminal states with no exits', () => {
    for (const s of ['REJECTED', 'ADMITTED', 'WITHDRAWN'] as const) expect(APPLICATION_TRANSITIONS[s]).toEqual([]);
    for (const s of APPLICATION_STATUSES) expect(APPLICATION_TRANSITIONS[s]).not.toContain(s);
  });
});

describe('formatSequenceNumber', () => {
  it('pads and prefixes', () => {
    expect(formatSequenceNumber('cen', 2026, 42)).toBe('CEN-2026-0042');
    expect(formatSequenceNumber('', 2026, 7)).toBe('2026-0007');
    expect(formatSequenceNumber('ADM', 2026, 12345)).toBe('ADM-2026-12345');
  });
  it('rejects invalid values', () => {
    expect(() => formatSequenceNumber('A', 2026, 0)).toThrow();
    expect(() => formatSequenceNumber('A', 2026, 1.5)).toThrow();
  });
});

describe('role data scopes', () => {
  it('restricts teachers to assigned sections and students to own records', () => {
    expect(getSystemRoleTemplate('teacher').dataScope).toBe('ASSIGNED_SECTIONS');
    expect(getSystemRoleTemplate('class_teacher').dataScope).toBe('ASSIGNED_SECTIONS');
    expect(getSystemRoleTemplate('student').dataScope).toBe('OWN_RECORDS');
    expect(getSystemRoleTemplate('principal').dataScope).toBe('CAMPUS');
    expect(SYSTEM_ROLE_TEMPLATES.every((r) => ['CAMPUS', 'ASSIGNED_SECTIONS', 'OWN_RECORDS'].includes(r.dataScope))).toBe(true);
  });
});
