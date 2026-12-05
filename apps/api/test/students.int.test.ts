import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import {
  createOrganization,
  createTestApp,
  createUser,
  loginAs,
  type Client,
  type OrgFixture,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // campus administrator, campus A
let adminB: Client; // campus administrator, campus B
let teacher: Client; // teacher assigned to section A1 only
let principal: Client;
let receptionist: Client;
let orgAdmin: Client; // organization admin: holds the sensitive medical permission
let teacherId: string;

const today = todayIso();
const ids = {} as Record<
  'year' | 'nextYear' | 'g1' | 'g2' | 'a1' | 'a2' | 'g2a' | 'classB' | 'sectionB' | 'subject',
  string
>;

const guardian = (phone: string) => ({
  relationship: 'FATHER',
  isPrimary: true,
  guardian: { firstName: 'Imran', lastName: 'Khan', phone },
});

const student = (firstName: string, sectionId: string, extra: object = {}) => ({
  firstName,
  lastName: 'Ali',
  gender: 'MALE',
  dateOfBirth: '2016-04-12',
  admissionDate: addDays(today, -30),
  sectionId,
  guardians: [guardian(`+92300${Math.floor(1000000 + Math.random() * 8999999)}`)],
  ...extra,
});

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  const B = org.campuses.b;

  ids.year = (
    await p.academicYear.create({
      data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: new Date(`${addDays(today, -200)}T00:00:00Z`), endDate: new Date(`${addDays(today, 165)}T00:00:00Z`) },
    })
  ).id;
  ids.nextYear = (
    await p.academicYear.create({
      data: { organizationId: o, name: 'Next', code: 'NXT', startDate: new Date(`${addDays(today, 166)}T00:00:00Z`), endDate: new Date(`${addDays(today, 530)}T00:00:00Z`) },
    })
  ).id;
  ids.g1 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 1', code: 'G1', gradeLevel: 1 } })).id;
  ids.g2 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 2', code: 'G2', gradeLevel: 2 } })).id;
  ids.classB = (await p.schoolClass.create({ data: { organizationId: o, campusId: B, name: 'Grade 1', code: 'G1', gradeLevel: 1 } })).id;
  ids.a1 = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g1, name: 'A', code: 'A', capacity: 3 } })).id;
  ids.a2 = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g1, name: 'B', code: 'B', capacity: 30 } })).id;
  ids.g2a = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g2, name: 'A', code: 'A', capacity: 30 } })).id;
  ids.sectionB = (await p.section.create({ data: { organizationId: o, campusId: B, classId: ids.classB, name: 'A', code: 'A', capacity: 30 } })).id;
  ids.subject = (await p.subject.create({ data: { organizationId: o, name: 'Mathematics', code: 'MATH' } })).id;
  await p.holiday.create({
    data: { organizationId: o, name: 'Founders Day', startDate: new Date(`${addDays(today, -3)}T00:00:00Z`), endDate: new Date(`${addDays(today, -3)}T00:00:00Z`) },
  });

  const adminUser = await createUser(p, org, [{ role: 'campus_administrator', campusId: A }]);
  const adminBUser = await createUser(p, org, [{ role: 'campus_administrator', campusId: B }]);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  const principalUser = await createUser(p, org, [{ role: 'principal', campusId: A }]);
  const receptionistUser = await createUser(p, org, [{ role: 'receptionist', campusId: A }]);
  teacherId = teacherUser.id;
  admin = await loginAs(t.app, adminUser.email);
  adminB = await loginAs(t.app, adminBUser.email);
  teacher = await loginAs(t.app, teacherUser.email);
  principal = await loginAs(t.app, principalUser.email);
  receptionist = await loginAs(t.app, receptionistUser.email);
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
});
afterAll(() => t.close());

describe('academics', () => {
  it('maps subjects to classes and assigns teachers only to curriculum subjects', async () => {
    const bad = await admin.post('/academics/teaching-assignments', {
      academicYearId: ids.year,
      sectionId: ids.a1,
      subjectId: ids.subject,
      teacherId,
    });
    expect(bad.status).toBe(400);
    expect((await admin.post('/academics/class-subjects', { classId: ids.g1, subjectId: ids.subject, periodsPerWeek: 6 })).status).toBe(201);
    const ok = await admin.post('/academics/teaching-assignments', {
      academicYearId: ids.year,
      sectionId: ids.a1,
      subjectId: ids.subject,
      teacherId,
      isClassTeacher: true,
    });
    expect(ok.status).toBe(201);
  });

  it('gives teachers only their assigned sections as options', async () => {
    const res = await teacher.get('/academics/options');
    expect(res.status).toBe(200);
    expect(res.body.sections.map((s: { id: string }) => s.id)).toEqual([ids.a1]);
    const adminOpts = await admin.get('/academics/options');
    expect(adminOpts.body.sections.map((s: { id: string }) => s.id).sort()).toEqual([ids.a1, ids.a2, ids.g2a].sort());
  });

  it('lists active subjects of the organization for pickers', async () => {
    const res = await teacher.get('/academics/subjects');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({ id: ids.subject, name: 'Mathematics', code: 'MATH' })]);
    expect((await receptionist.get('/academics/subjects')).status).toBe(403);
  });
});

let s1: string; // in A1
let s2: string; // in A2
describe('student registration', () => {
  it('registers a student with an admission number, guardian and enrollment', async () => {
    const res = await admin.post('/students', student('Ahmed', ids.a1));
    expect(res.status).toBe(201);
    expect(res.body.admissionNumber).toMatch(/^ADM-\d{4}-\d{4}$/);
    expect(res.body.rollNumber).toBe(1);
    s1 = res.body.id;
    const profile = await admin.get(`/students/${s1}`);
    expect(profile.status).toBe(200);
    expect(profile.body.guardians).toHaveLength(1);
    expect(profile.body.guardians[0].isPrimary).toBe(true);
    expect(profile.body.currentEnrollment.section.id).toBe(ids.a1);
    expect(profile.body.dateOfBirth).toBe('2016-04-12');
    s2 = (await admin.post('/students', student('Bilal', ids.a2))).body.id;
  });

  it('rejects invalid input and enforces section capacity', async () => {
    expect((await admin.post('/students', { ...student('X', ids.a1), guardians: [] })).status).toBe(400);
    expect((await admin.post('/students', student('Two', ids.a1))).status).toBe(201);
    expect((await admin.post('/students', student('Three', ids.a1))).status).toBe(201);
    const full = await admin.post('/students', student('Four', ids.a1));
    expect(full.status).toBe(409);
    expect(full.body.message).toMatch(/full/);
  });

  it('isolates campuses: another campus cannot see or register into campus A', async () => {
    expect((await adminB.get(`/students/${s1}`)).status).toBe(404);
    const list = await adminB.get('/students');
    expect(list.body.items).toHaveLength(0);
    expect((await adminB.post('/students', student('Intruder', ids.a1))).status).toBe(400);
  });

  it('limits teachers to students of assigned sections, read-only', async () => {
    const list = await teacher.get('/students');
    expect(list.status).toBe(200);
    expect(list.body.items.every((s: { currentEnrollment: { section: { id: string } } }) => s.currentEnrollment.section.id === ids.a1)).toBe(true);
    expect((await teacher.get(`/students/${s1}`)).status).toBe(200);
    expect((await teacher.get(`/students/${s2}`)).status).toBe(404);
    expect((await teacher.patch(`/students/${s1}`, { firstName: 'Hacked' })).status).toBe(403);
  });

  it('restricts medical information', async () => {
    expect((await teacher.get(`/students/${s1}/medical`)).status).toBe(403);
    const profile = await teacher.get(`/students/${s1}`);
    expect(profile.body.canViewMedical).toBe(false);
    expect(profile.body.medical).toBeUndefined();
    // Medical data is sensitive: even campus administrators need an explicit grant.
    expect((await admin.get(`/students/${s1}/medical`)).status).toBe(403);
    expect((await orgAdmin.put(`/students/${s1}/medical`, { bloodGroup: 'B+', allergies: 'Peanuts' })).status).toBe(200);
    expect((await orgAdmin.get(`/students/${s1}/medical`)).body.allergies).toBe('Peanuts');
    expect((await orgAdmin.get(`/students/${s1}`)).body.medical.bloodGroup).toBe('B+');
    const audit = await t.prisma.auditLog.findFirst({ where: { entityType: 'StudentMedical', entityId: s1 } });
    expect(audit!.after).toBeNull(); // values are never written to the audit trail
  });

  it('keeps one primary guardian and at least one guardian', async () => {
    const add = await admin.post(`/students/${s1}/guardians`, {
      relationship: 'MOTHER',
      isPrimary: true,
      guardian: { firstName: 'Sara', lastName: 'Khan', phone: '+923001112223' },
    });
    expect(add.status).toBe(201);
    const profile = await admin.get(`/students/${s1}`);
    expect(profile.body.guardians.filter((g: { isPrimary: boolean }) => g.isPrimary)).toHaveLength(1);
    expect(profile.body.guardians[0].guardian.firstName).toBe('Sara');
    const fatherId = profile.body.guardians[1].guardian.id;
    expect((await admin.delete(`/students/${s1}/guardians/${fatherId}`)).status).toBe(204);
    const motherId = profile.body.guardians[0].guardian.id;
    expect((await admin.delete(`/students/${s1}/guardians/${motherId}`)).status).toBe(400);
  });
});

describe('student attendance', () => {
  it('marks attendance once per student per day and updates instead of duplicating', async () => {
    const register = await teacher.get(`/attendance/sections/${ids.a1}?date=${today}`);
    expect(register.status).toBe(200);
    const students = register.body.students as { id: string }[];
    expect(students.length).toBe(3);
    const records = students.map((s, i) => ({ studentId: s.id, status: i === 0 ? 'ABSENT' : 'PRESENT' }));
    const first = await teacher.put(`/attendance/sections/${ids.a1}`, { date: today, records });
    expect(first.status).toBe(200);
    expect(first.body.created).toBe(3);
    const again = await teacher.put(`/attendance/sections/${ids.a1}`, {
      date: today,
      records: records.map((r) => ({ ...r, status: 'PRESENT' })),
    });
    expect(again.body).toMatchObject({ created: 0, updated: 1 });
    expect(await t.prisma.studentAttendance.count({ where: { sectionId: ids.a1, date: new Date(`${today}T00:00:00Z`) } })).toBe(3);
  });

  it('rejects other sections, future dates, holidays and unenrolled students', async () => {
    expect((await teacher.get(`/attendance/sections/${ids.a2}?date=${today}`)).status).toBe(404);
    expect((await teacher.put(`/attendance/sections/${ids.a2}`, { date: today, records: [{ studentId: s2, status: 'PRESENT' }] })).status).toBe(404);
    expect((await admin.put(`/attendance/sections/${ids.a1}`, { date: addDays(today, 3), records: [{ studentId: s1, status: 'PRESENT' }] })).status).toBe(400);
    const holiday = await admin.put(`/attendance/sections/${ids.a1}`, { date: addDays(today, -3), records: [{ studentId: s1, status: 'PRESENT' }] });
    expect(holiday.status).toBe(400);
    expect(holiday.body.message).toMatch(/holiday/);
    expect((await admin.put(`/attendance/sections/${ids.a1}`, { date: today, records: [{ studentId: s2, status: 'PRESENT' }] })).status).toBe(400);
  });

  let pastRecordId: string;
  it('requires a correction request to change past attendance', async () => {
    const past = addDays(today, -1);
    expect((await teacher.put(`/attendance/sections/${ids.a1}`, { date: past, records: [{ studentId: s1, status: 'ABSENT' }] })).status).toBe(200);
    const change = await teacher.put(`/attendance/sections/${ids.a1}`, { date: past, records: [{ studentId: s1, status: 'PRESENT' }] });
    expect(change.status).toBe(403);
    const reg = await teacher.get(`/attendance/sections/${ids.a1}?date=${past}`);
    pastRecordId = reg.body.students.find((s: { id: string }) => s.id === s1).attendance.id;
  });

  it('runs the correction workflow without self-approval or double decisions', async () => {
    const req = await teacher.post('/attendance/corrections', { attendanceId: pastRecordId, requestedStatus: 'LATE', reason: 'Arrived after assembly' });
    expect(req.status).toBe(201);
    expect((await teacher.post('/attendance/corrections', { attendanceId: pastRecordId, requestedStatus: 'PRESENT', reason: 'Again' })).status).toBe(409);
    expect((await teacher.post(`/attendance/corrections/${req.body.id}/decision`, { approve: true })).status).toBe(403);
    const ok = await principal.post(`/attendance/corrections/${req.body.id}/decision`, { approve: true, note: 'Verified' });
    expect(ok.status).toBe(200);
    expect((await principal.post(`/attendance/corrections/${req.body.id}/decision`, { approve: false })).status).toBe(409);
    expect((await t.prisma.studentAttendance.findUnique({ where: { id: pastRecordId } }))!.status).toBe('LATE');
  });

  it('reports summaries and low-attendance defaulters from real records', async () => {
    const report = await admin.get(`/attendance/students/${s1}?from=${addDays(today, -10)}&to=${today}`);
    expect(report.status).toBe(200);
    expect(report.body.summary.total).toBe(2);
    expect(report.body.summary.percentage).toBe(100);
    const overview = await admin.get(`/attendance/overview?date=${today}`);
    expect(overview.body.markedSections).toBe(1);
    const other = (await admin.get(`/attendance/sections/${ids.a1}?date=${today}`)).body.students.find((s: { id: string }) => s.id !== s1);
    expect((await admin.put(`/attendance/sections/${ids.a1}`, { date: addDays(today, -2), records: [{ studentId: other.id, status: 'ABSENT' }] })).status).toBe(200);
    const range = `from=${addDays(today, -10)}&to=${today}`;
    const defaulters = await admin.get(`/attendance/defaulters?${range}`);
    expect(defaulters.status).toBe(200);
    expect(defaulters.body.threshold).toBe(75);
    expect(defaulters.body.items.map((d: { studentId: string; percentage: number }) => [d.studentId, d.percentage])).toEqual([[other.id, 50]]);
    expect((await admin.get(`/attendance/defaulters?${range}&threshold=101`)).status).toBe(400);
    expect((await adminB.get(`/attendance/defaulters?${range}&threshold=100`)).body.items).toHaveLength(0);
  });
});

describe('admissions workflow', () => {
  let appId: string;
  it('moves an enquiry through application, review and admission', async () => {
    const enquiry = await receptionist.post('/admissions/enquiries', {
      campusId: org.campuses.a,
      classId: ids.g2,
      studentName: 'Zara Ahmed',
      guardianName: 'Ahmed Raza',
      phone: '+923331234567',
    });
    expect(enquiry.status).toBe(201);
    const app = await admin.post('/admissions/applications', {
      campusId: org.campuses.a,
      academicYearId: ids.year,
      classId: ids.g2,
      enquiryId: enquiry.body.id,
      firstName: 'Zara',
      lastName: 'Ahmed',
      gender: 'FEMALE',
      dateOfBirth: '2015-02-01',
      guardian: { firstName: 'Ahmed', lastName: 'Raza', phone: '+923331234567', relationship: 'FATHER' },
    });
    expect(app.status).toBe(201);
    expect(app.body.applicationNumber).toMatch(/^APP-\d{4}-\d{4}$/);
    appId = app.body.id;
    expect((await receptionist.post(`/admissions/applications/${appId}/decision`, { status: 'APPROVED' })).status).toBe(403);
    expect((await admin.post(`/admissions/applications/${appId}/admit`, { sectionId: ids.g2a, admissionDate: today })).status).toBe(400);
    expect((await principal.post(`/admissions/applications/${appId}/decision`, { status: 'REJECTED' })).status).toBe(400);
    expect((await principal.post(`/admissions/applications/${appId}/decision`, { status: 'APPROVED' })).status).toBe(200);
    expect((await principal.post(`/admissions/applications/${appId}/decision`, { status: 'UNDER_REVIEW' })).status).toBe(403);
    expect((await admin.post(`/admissions/applications/${appId}/decision`, { status: 'UNDER_REVIEW' })).status).toBe(400);
  });

  it('admits into a section of the applied class exactly once', async () => {
    expect((await admin.post(`/admissions/applications/${appId}/admit`, { sectionId: ids.a2, admissionDate: today })).status).toBe(400);
    const admitted = await admin.post(`/admissions/applications/${appId}/admit`, { sectionId: ids.g2a, admissionDate: today });
    expect(admitted.status).toBe(200);
    expect(admitted.body.admissionNumber).toMatch(/^ADM-/);
    expect((await admin.post(`/admissions/applications/${appId}/admit`, { sectionId: ids.g2a, admissionDate: today })).status).toBe(400);
    const app = await admin.get(`/admissions/applications/${appId}`);
    expect(app.body.status).toBe('ADMITTED');
    expect(app.body.student.id).toBe(admitted.body.id);
    const enquiry = await t.prisma.admissionEnquiry.findFirst({ where: { applications: { some: { id: appId } } } });
    expect(enquiry!.status).toBe('CONVERTED');
  });
});

describe('enrollment lifecycle preserves history', () => {
  it('transfers a student and keeps the previous placement', async () => {
    const res = await admin.post(`/students/${s2}/transfer`, { toSectionId: ids.g2a, effectiveDate: today, reason: 'Assessment placement' });
    expect(res.status).toBe(200);
    const enrollments = await t.prisma.enrollment.findMany({ where: { studentId: s2 }, orderBy: { createdAt: 'asc' } });
    expect(enrollments.map((e) => e.status)).toEqual(['TRANSFERRED', 'ACTIVE']);
    expect(enrollments[0]!.endReason).toBe('Assessment placement');
  });

  it('promotes students into the next academic year with grade checks', async () => {
    const studentsInA1 = (await admin.get(`/students?sectionId=${ids.a1}`)).body.items.map((s: { id: string }) => s.id);
    const backwards = await admin.post('/students/promotions', {
      fromSectionId: ids.a1,
      toAcademicYearId: ids.nextYear,
      toSectionId: ids.a2,
      studentIds: studentsInA1,
      effectiveDate: addDays(today, 166),
    });
    expect(backwards.status).toBe(400);
    const ok = await admin.post('/students/promotions', {
      fromSectionId: ids.a1,
      toAcademicYearId: ids.nextYear,
      toSectionId: ids.g2a,
      studentIds: studentsInA1,
      effectiveDate: addDays(today, 166),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.count).toBe(studentsInA1.length);
    const history = await t.prisma.enrollment.findMany({ where: { studentId: s1 }, orderBy: { createdAt: 'asc' } });
    expect(history.map((e) => e.status)).toEqual(['PROMOTED', 'ACTIVE']);
    expect(history[1]!.academicYearId).toBe(ids.nextYear);
  });

  it('withdraws a student and makes the record read-only', async () => {
    expect((await admin.post(`/students/${s2}/withdraw`, { effectiveDate: today, reason: 'Family relocated' })).status).toBe(200);
    expect((await admin.post(`/students/${s2}/status`, { status: 'ACTIVE', reason: 'Oops' })).status).toBe(400);
    const timeline = await admin.get(`/students/${s2}/timeline`);
    expect(timeline.body.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['ADMIT', 'TRANSFER', 'WITHDRAW']));
  });
});

describe('student import', () => {
  const row = (firstName: string, extra: object = {}) => ({
    firstName,
    lastName: 'Import',
    gender: 'female',
    dateOfBirth: '2016-01-15',
    className: 'Grade 1',
    sectionName: 'B',
    guardianFirstName: 'Nadia',
    guardianLastName: 'Import',
    guardianPhone: '+923009998887',
    guardianRelationship: 'mother',
    ...extra,
  });

  it('validates rows in a dry run and imports nothing when any row is invalid', async () => {
    const dry = await admin.post('/students/import', {
      campusId: org.campuses.a,
      fileName: 'students.csv',
      dryRun: true,
      rows: [row('Ayesha'), row('Bad', { sectionName: 'Z' }), row('Ayesha')],
    });
    expect(dry.status).toBe(200);
    expect(dry.body.validRows).toBe(1);
    expect(dry.body.errors.map((e: { row: number }) => e.row).sort()).toEqual([2, 3]);
    const failed = await admin.post('/students/import', { campusId: org.campuses.a, fileName: 'students.csv', dryRun: false, rows: [row('Ayesha'), row('Bad', { sectionName: 'Z' })] });
    expect(failed.body.imported).toBe(0);
    expect(await t.prisma.student.count({ where: { lastName: 'Import' } })).toBe(0);
  });

  it('imports valid rows atomically and records history', async () => {
    const res = await admin.post('/students/import', { campusId: org.campuses.a, fileName: 'ok.csv', dryRun: false, rows: [row('Ayesha'), row('Hina')] });
    expect(res.body.imported).toBe(2);
    expect(await t.prisma.student.count({ where: { lastName: 'Import' } })).toBe(2);
    const history = await admin.get('/students/imports');
    expect(history.body.map((h: { status: string }) => h.status)).toEqual(['COMPLETED', 'FAILED']);
    expect((await adminB.post('/students/import', { campusId: org.campuses.a, fileName: 'x.csv', dryRun: true, rows: [row('X')] })).status).toBe(400);
  });
});
