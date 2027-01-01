import { describe, expect, it } from 'vitest';
import { devicePunchesSchema, employeeSchema, employeeStatusSchema, leaveDecisionSchema, leaveEncashmentSchema, leaveRequestSchema, leaveTypeSchema, markStaffAttendanceSchema, payrollBonusSchema, payrollPaySchema, punchImportSchema, punchRowSchema, salarySchema, staffClockSettingsSchema } from './hr.js';

const id = '0190a0b0-0000-7000-8000-000000000001';
const id2 = '0190a0b0-0000-7000-8000-000000000002';

describe('hr schemas', () => {
  it('validates employees and normalises empty values', () => {
    const e = employeeSchema.parse({ campusId: id, firstName: ' Sara ', lastName: 'Khan', gender: 'FEMALE', joinDate: '2026-08-01', email: '', dateOfBirth: '' });
    expect(e).toMatchObject({ firstName: 'Sara', email: null, dateOfBirth: null, employmentType: 'PERMANENT', userId: null });
    expect(employeeSchema.safeParse({ campusId: id, firstName: 'A', lastName: 'B', gender: 'FEMALE' }).success).toBe(false);
  });

  it('requires a leaving date and reason when employment ends', () => {
    expect(employeeStatusSchema.safeParse({ status: 'SUSPENDED' }).success).toBe(true);
    const bad = employeeStatusSchema.safeParse({ status: 'RESIGNED' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path[0])).toEqual(['leftOn', 'reason']);
    expect(employeeStatusSchema.safeParse({ status: 'RESIGNED', leftOn: '2026-12-31', reason: 'Moved to another city' }).success).toBe(true);
  });

  it('marks each employee once with sensible times', () => {
    const base = { campusId: id, date: '2026-12-17' };
    expect(markStaffAttendanceSchema.safeParse({ ...base, records: [{ employeeId: id, status: 'PRESENT', checkIn: '08:00', checkOut: '14:00' }] }).success).toBe(true);
    expect(markStaffAttendanceSchema.safeParse({ ...base, records: [{ employeeId: id, status: 'PRESENT' }, { employeeId: id, status: 'ABSENT' }] }).success).toBe(false);
    expect(markStaffAttendanceSchema.safeParse({ ...base, records: [{ employeeId: id, status: 'PRESENT', checkIn: '14:00', checkOut: '08:00' }] }).success).toBe(false);
  });

  it('checks leave dates and decisions', () => {
    expect(leaveRequestSchema.safeParse({ leaveTypeId: id, startDate: '2026-12-18', endDate: '2026-12-17', reason: 'Family wedding' }).success).toBe(false);
    expect(leaveRequestSchema.parse({ leaveTypeId: id, startDate: '2026-12-17', endDate: '2026-12-18', reason: 'Family wedding' }).employeeId).toBeNull();
    expect(leaveDecisionSchema.safeParse({ decision: 'APPROVED' }).success).toBe(true);
    expect(leaveDecisionSchema.safeParse({ decision: 'REJECTED' }).success).toBe(false);
  });

  it('validates salaries and salary payments', () => {
    const ok = { effectiveFrom: '2026-12-01', basicSalary: 60000, items: [{ componentId: id, amount: 15000 }], accountNumber: 'PK00 0000 1234' };
    expect(salarySchema.safeParse(ok).success).toBe(true);
    expect(salarySchema.safeParse({ ...ok, accountNumber: '' }).success).toBe(false);
    expect(salarySchema.safeParse({ ...ok, paymentMethod: 'CASH', accountNumber: '' }).success).toBe(true);
    expect(salarySchema.safeParse({ ...ok, items: [{ componentId: id, amount: 1 }, { componentId: id, amount: 2 }] }).success).toBe(false);
    expect(salarySchema.safeParse({ ...ok, items: [{ componentId: id, amount: 1 }, { componentId: id2, amount: 2 }] }).success).toBe(true);
    expect(payrollPaySchema.safeParse({ paidOn: '2026-12-31', method: 'BANK_TRANSFER' }).success).toBe(false);
    expect(payrollPaySchema.safeParse({ paidOn: '2026-12-31', method: 'CASH' }).success).toBe(true);
  });
});

describe('timetable schemas', () => {
  it('bounds the solver time limit and needs a name', async () => {
    const { generateTimetableSchema } = await import('./timetable.js');
    const id = '0190f5d2-6d2b-7c3e-8a1f-2b3c4d5e6f70';
    expect(generateTimetableSchema.parse({ campusId: id, academicYearId: id, name: 'Term 1' }).timeLimitSeconds).toBe(20);
    expect(generateTimetableSchema.safeParse({ campusId: id, academicYearId: id, name: 'Term 1', timeLimitSeconds: 600 }).success).toBe(false);
    expect(generateTimetableSchema.safeParse({ campusId: id, academicYearId: id, name: '' }).success).toBe(false);
  });
});

describe('encashment, bonuses and punches', () => {
  it('only lets paid leave with an allowance be encashed, within that allowance', () => {
    const base = { name: 'Annual', code: 'AL', daysPerYear: 14 };
    expect(leaveTypeSchema.parse(base)).toMatchObject({ allowsEncashment: false, maxEncashDays: null });
    expect(leaveTypeSchema.safeParse({ ...base, allowsEncashment: true, maxEncashDays: 5 }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ ...base, allowsEncashment: true, isPaid: false }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ ...base, daysPerYear: 0, allowsEncashment: true }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ ...base, allowsEncashment: true, maxEncashDays: 15 }).success).toBe(false);
    expect(leaveEncashmentSchema.safeParse({ employeeId: id, leaveTypeId: id2, days: 1.5, reason: 'Unused days' }).success).toBe(true);
    expect(leaveEncashmentSchema.safeParse({ employeeId: id, leaveTypeId: id2, days: 1.3, reason: 'Unused days' }).success).toBe(false);
    expect(leaveEncashmentSchema.safeParse({ employeeId: id, leaveTypeId: id2, days: 0, reason: 'Unused days' }).success).toBe(false);
  });

  it('needs a positive bonus with a reason, taxable unless said otherwise', () => {
    expect(payrollBonusSchema.parse({ employeeId: id, period: '2026-12', amount: 5000, reason: 'Eid bonus' }).isTaxable).toBe(true);
    expect(payrollBonusSchema.safeParse({ employeeId: id, period: '2026-12', amount: 0, reason: 'Eid bonus' }).success).toBe(false);
    expect(payrollBonusSchema.safeParse({ employeeId: id, period: '2026-12', amount: -1, reason: 'Eid bonus' }).success).toBe(false);
    expect(payrollBonusSchema.safeParse({ employeeId: id, period: '2026-13', amount: 1, reason: 'Eid bonus' }).success).toBe(false);
  });

  it('checks clock settings and punch rows, and caps batch sizes', () => {
    expect(staffClockSettingsSchema.safeParse({ campusId: id, startTime: '08:00', graceMinutes: 10 }).success).toBe(true);
    expect(staffClockSettingsSchema.safeParse({ campusId: id, startTime: '25:00', graceMinutes: 10 }).success).toBe(false);
    expect(staffClockSettingsSchema.safeParse({ campusId: id, startTime: '08:00', graceMinutes: 241 }).success).toBe(false);
    expect(punchRowSchema.safeParse({ employeeNumber: 'EMP-1', timestamp: '2026-12-14 08:00' }).success).toBe(true);
    expect(punchRowSchema.safeParse({ employeeNumber: 'EMP-1', timestamp: '14-12-2026 08:00' }).success).toBe(false);
    expect(punchRowSchema.safeParse({ employeeNumber: '', timestamp: '2026-12-14 08:00' }).success).toBe(false);
    const row = { employeeNumber: 'EMP-1', timestamp: '2026-12-14 08:00' };
    expect(punchImportSchema.parse({ campusId: id, fileName: 'a.csv', rows: [row] }).dryRun).toBe(true);
    expect(punchImportSchema.safeParse({ campusId: id, fileName: 'a.csv', rows: Array.from({ length: 5001 }, () => row) }).success).toBe(false);
    expect(devicePunchesSchema.safeParse({ punches: [] }).success).toBe(false);
    expect(devicePunchesSchema.safeParse({ punches: Array.from({ length: 501 }, () => row) }).success).toBe(false);
  });
});
