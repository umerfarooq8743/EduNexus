import { describe, expect, it } from 'vitest';
import {
  admitApplicationSchema,
  applicationDecisionSchema,
  attendanceRangeQuerySchema,
  createStudentSchema,
  markAttendanceSchema,
  studentImportRowSchema,
  changePasswordSchema,
  codeSchema,
  createAcademicYearSchema,
  createGradingScaleSchema,
  createOrganizationSchema,
  createRoleSchema,
  createShiftSchema,
  listQuerySchema,
  loginSchema,
  passwordSchema,
  phoneSchema,
  resetPasswordSchema,
  inviteUserSchema,
} from './index.js';

const uuid = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';

describe('passwordSchema', () => {
  it.each(['Short1!', 'alllowercaseletters', 'ALLUPPER12345'])('rejects weak password %s', (pw) => {
    expect(passwordSchema.safeParse(pw).success).toBe(false);
  });
  it.each(['Correct-Horse9', 'longpassword1!', 'MixedCase12345'])(
    'accepts strong password %s',
    (pw) => {
      expect(passwordSchema.safeParse(pw).success).toBe(true);
    },
  );
  it('enforces the minimum length boundary exactly', () => {
    expect(passwordSchema.safeParse('Abcdefgh1').success).toBe(false); // 9 chars
    expect(passwordSchema.safeParse('Abcdefgh12').success).toBe(true); // 10 chars
  });
  it('rejects absurdly long passwords', () => {
    expect(passwordSchema.safeParse(`Aa1${'x'.repeat(130)}`).success).toBe(false);
  });
});

describe('auth schemas', () => {
  it('normalises login email', () => {
    const r = loginSchema.parse({ email: '  Admin@School.EDU ', password: 'x' });
    expect(r.email).toBe('admin@school.edu');
  });
  it('requires matching confirmation on reset', () => {
    const r = resetPasswordSchema.safeParse({
      token: 'a'.repeat(32),
      password: 'Correct-Horse9',
      confirmPassword: 'Correct-Horse8',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['confirmPassword']);
  });
  it('rejects reusing the current password', () => {
    const r = changePasswordSchema.safeParse({
      currentPassword: 'Correct-Horse9',
      newPassword: 'Correct-Horse9',
      confirmPassword: 'Correct-Horse9',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === 'newPassword')).toBe(true);
  });
});

describe('common primitives', () => {
  it('uppercases codes and rejects invalid characters', () => {
    expect(codeSchema.parse('grade-1')).toBe('GRADE-1');
    expect(codeSchema.safeParse('-bad').success).toBe(false);
    expect(codeSchema.safeParse('has space').success).toBe(false);
    expect(codeSchema.safeParse('x'.repeat(21)).success).toBe(false);
  });
  it('normalises empty phone to null', () => {
    expect(phoneSchema.parse('')).toBeNull();
    expect(phoneSchema.parse(undefined)).toBeNull();
    expect(phoneSchema.parse('+92 300 1234567')).toBe('+92 300 1234567');
    expect(phoneSchema.safeParse('call me').success).toBe(false);
  });
  it('applies list query defaults and bounds', () => {
    expect(listQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20, sortOrder: 'asc' });
    expect(listQuerySchema.parse({ page: '3', pageSize: '50' })).toMatchObject({
      page: 3,
      pageSize: 50,
    });
    expect(listQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(listQuerySchema.safeParse({ sortBy: 'name; drop table' }).success).toBe(false);
    expect(listQuerySchema.parse({ isActive: 'false' }).isActive).toBe(false);
  });
});

describe('organization & users', () => {
  it('validates organization slug and admin', () => {
    const base = {
      name: 'Crescent Schools',
      slug: 'crescent-schools',
      admin: { firstName: 'Sara', lastName: 'Malik', email: 'sara@crescent.edu' },
    };
    expect(createOrganizationSchema.safeParse(base).success).toBe(true);
    expect(createOrganizationSchema.safeParse({ ...base, slug: 'Bad Slug' }).success).toBe(false);
    expect(createOrganizationSchema.parse(base).currency).toBe('USD');
  });
  it('requires at least one role on invite', () => {
    const r = inviteUserSchema.safeParse({
      firstName: 'A',
      lastName: 'B',
      email: 'a@b.co',
      roleAssignments: [],
    });
    expect(r.success).toBe(false);
  });
  it('accepts org-wide and campus-scoped role assignments', () => {
    const r = inviteUserSchema.parse({
      firstName: 'A',
      lastName: 'B',
      email: 'a@b.co',
      roleAssignments: [
        { roleId: uuid, campusId: null },
        { roleId: uuid, campusId: uuid, expiresAt: '2027-01-01T00:00:00Z' },
      ],
    });
    expect(r.roleAssignments[0]?.expiresAt).toBeNull();
  });
});

describe('roles', () => {
  it('rejects unknown permissions and de-duplicates', () => {
    expect(createRoleSchema.safeParse({ name: 'X', permissions: ['students:fly'] }).success).toBe(
      false,
    );
    const r = createRoleSchema.parse({
      name: 'X',
      permissions: ['students:view', 'students:view'],
    });
    expect(r.permissions).toEqual(['students:view']);
  });
});

describe('master data', () => {
  it('rejects academic years that end before they start', () => {
    const r = createAcademicYearSchema.safeParse({
      name: '2026-27',
      code: 'AY2627',
      startDate: '2027-03-31',
      endDate: '2026-04-01',
    });
    expect(r.success).toBe(false);
  });
  it('accepts same-day ranges', () => {
    expect(
      createAcademicYearSchema.safeParse({
        name: 'X',
        code: 'X',
        startDate: '2026-04-01',
        endDate: '2026-04-01',
      }).success,
    ).toBe(true);
  });
  it('requires shift end after start', () => {
    const base = { campusId: uuid, name: 'Morning', code: 'AM', workingDays: ['MON'] };
    expect(
      createShiftSchema.safeParse({ ...base, startTime: '08:00', endTime: '08:00' }).success,
    ).toBe(false);
    expect(
      createShiftSchema.safeParse({ ...base, startTime: '08:00', endTime: '13:30' }).success,
    ).toBe(true);
    expect(
      createShiftSchema.safeParse({ ...base, startTime: '24:00', endTime: '25:00' }).success,
    ).toBe(false);
  });
  it('detects overlapping grade bands', () => {
    const r = createGradingScaleSchema.safeParse({
      name: 'Standard',
      bands: [
        { grade: 'A', minPercent: 80, maxPercent: 100 },
        { grade: 'B', minPercent: 70, maxPercent: 80 },
      ],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/overlaps/);
  });
  it('detects duplicate grade names', () => {
    const r = createGradingScaleSchema.safeParse({
      name: 'Standard',
      bands: [
        { grade: 'A', minPercent: 80, maxPercent: 100 },
        { grade: 'a', minPercent: 70, maxPercent: 79.99 },
      ],
    });
    expect(r.success).toBe(false);
  });
  it('accepts contiguous non-overlapping bands', () => {
    const r = createGradingScaleSchema.safeParse({
      name: 'Standard',
      bands: [
        { grade: 'A', minPercent: 80, maxPercent: 100 },
        { grade: 'B', minPercent: 70, maxPercent: 79.99 },
        { grade: 'F', minPercent: 0, maxPercent: 39.99, isPassing: false },
      ],
    });
    expect(r.success).toBe(true);
  });
});

describe('students', () => {
  const sectionId = '01a247c8-9984-74c8-a60c-912816697bec';
  it('treats an empty roll number as "next free number" and rejects zero', () => {
    const parse = (rollNumber: unknown) => admitApplicationSchema.safeParse({ sectionId, admissionDate: '2026-12-01', rollNumber });
    expect(parse('').data?.rollNumber).toBeNull();
    expect(parse(null).data?.rollNumber).toBeNull();
    expect(parse(undefined).data?.rollNumber).toBeNull();
    expect(parse('12').data?.rollNumber).toBe(12);
    expect(parse(0).success).toBe(false);
    expect(parse('abc').success).toBe(false);
  });

  const guardian = { firstName: 'Imran', lastName: 'Khan', phone: '+92 300 1234567' };
  const student = {
    firstName: 'Ayesha',
    lastName: 'Khan',
    gender: 'FEMALE',
    dateOfBirth: '2016-03-14',
    admissionDate: '2026-04-01',
    sectionId,
    guardians: [{ relationship: 'FATHER', isPrimary: true, guardian }],
  };

  it('registers a student with one primary guardian and an admission date after birth', () => {
    expect(createStudentSchema.safeParse(student).success).toBe(true);
    expect(createStudentSchema.safeParse({ ...student, guardians: [] }).success).toBe(false);
    expect(createStudentSchema.safeParse({ ...student, admissionDate: '2015-01-01' }).success).toBe(false);
    const twoPrimary = { ...student, guardians: [student.guardians[0], { relationship: 'MOTHER', isPrimary: true, guardian: { ...guardian, firstName: 'Sana' } }] };
    expect(createStudentSchema.safeParse(twoPrimary).success).toBe(false);
  });

  it('requires a reason only when rejecting an application', () => {
    expect(applicationDecisionSchema.safeParse({ status: 'APPROVED' }).success).toBe(true);
    expect(applicationDecisionSchema.safeParse({ status: 'REJECTED' }).success).toBe(false);
    expect(applicationDecisionSchema.safeParse({ status: 'REJECTED', reason: 'Class is full' }).success).toBe(true);
    expect(applicationDecisionSchema.safeParse({ status: 'ADMITTED' }).success).toBe(false);
  });

  it('rejects future attendance dates and duplicate students in one register', () => {
    const rec = { studentId: sectionId, status: 'PRESENT' };
    expect(markAttendanceSchema.safeParse({ date: '2026-01-05', records: [rec] }).success).toBe(true);
    expect(markAttendanceSchema.safeParse({ date: '2999-01-01', records: [rec] }).success).toBe(false);
    expect(markAttendanceSchema.safeParse({ date: '2026-01-05', records: [rec, rec] }).success).toBe(false);
    expect(markAttendanceSchema.safeParse({ date: '2026-01-05', records: [] }).success).toBe(false);
  });

  it('limits attendance report ranges to one year in order', () => {
    expect(attendanceRangeQuerySchema.safeParse({ from: '2026-01-01', to: '2026-06-30' }).success).toBe(true);
    expect(attendanceRangeQuerySchema.safeParse({ from: '2026-06-30', to: '2026-01-01' }).success).toBe(false);
    expect(attendanceRangeQuerySchema.safeParse({ from: '2024-01-01', to: '2026-01-01' }).success).toBe(false);
  });

  it('normalizes import rows (case-insensitive gender and relationship)', () => {
    const row = {
      firstName: 'Ali',
      lastName: 'Raza',
      gender: 'male',
      dateOfBirth: '2015-05-05',
      className: 'Grade 4',
      sectionName: 'A',
      guardianFirstName: 'Asif',
      guardianLastName: 'Raza',
      guardianPhone: '+92 321 7654321',
      guardianRelationship: 'father',
    };
    const parsed = studentImportRowSchema.parse(row);
    expect(parsed.gender).toBe('MALE');
    expect(parsed.guardianRelationship).toBe('FATHER');
    expect(studentImportRowSchema.safeParse({ ...row, gender: 'x' }).success).toBe(false);
    expect(studentImportRowSchema.safeParse({ ...row, guardianRelationship: 'neighbour' }).success).toBe(false);
  });
});
