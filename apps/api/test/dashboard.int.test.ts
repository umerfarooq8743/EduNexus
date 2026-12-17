import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let campusAdmin: Client; // campus A, no payroll:view
let teacher: Client; // teaches Grade 5 – A only
let orgAdmin: Client;
let hr: Client; // organization-wide HR: staff, leave and payroll, no students
let accountant: Client; // none of these widgets
let today: string;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  const B = org.campuses.b;
  campusAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: A }])).email);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  teacher = await loginAs(t.app, teacherUser.email);
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
  const hrUser = await createUser(p, org, [{ role: 'hr_manager', campusId: null }]);
  hr = await loginAs(t.app, hrUser.email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);

  // The API's own "today" (organization time zone), so the fixtures line up with it.
  today = (await campusAdmin.get('/dashboard/today')).body.today as string;

  const year = (await p.academicYear.create({ data: { organizationId: o, name: '2026–27', code: 'CUR', isCurrent: true, startDate: day(addDays(today, -100)), endDate: day(addDays(today, 200)) } })).id;
  const g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  const secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: g5, name: 'A', code: 'A' } })).id;
  const secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: g5, name: 'B', code: 'B' } })).id;
  const g5b = (await p.schoolClass.create({ data: { organizationId: o, campusId: B, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  const math = (await p.subject.create({ data: { organizationId: o, code: 'MTH', name: 'Mathematics' } })).id;
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: year, sectionId: secA, subjectId: math, teacherId: teacherUser.id } });

  let n = 0;
  const enroll = async (sectionId: string, present: boolean | null) => {
    n++;
    const student = await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `D-${n}`, firstName: `Pupil${n}`, lastName: 'Test', gender: 'FEMALE', dateOfBirth: day('2015-01-01'), admissionDate: day(addDays(today, -90)) } });
    const e = await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: student.id, academicYearId: year, classId: g5, sectionId, rollNumber: n, startDate: day(addDays(today, -90)) } });
    if (present !== null) {
      await p.studentAttendance.create({ data: { organizationId: o, campusId: A, sectionId, studentId: student.id, enrollmentId: e.id, date: day(today), status: present ? 'PRESENT' : 'ABSENT', markedById: teacherUser.id } });
    }
  };
  await enroll(secA, true);
  await enroll(secA, false);
  await enroll(secB, null); // Grade 5 – B hasn't marked today

  const application = (campusId: string, classId: string, status: 'SUBMITTED' | 'APPROVED' | 'REJECTED') => {
    n++;
    return p.admissionApplication.create({
      data: { organizationId: o, campusId, academicYearId: year, classId, applicationNumber: `APP-T-${n}`, status, firstName: 'New', lastName: `Applicant${n}`, gender: 'MALE', dateOfBirth: day('2016-05-05'), address: {}, guardian: {} },
    });
  };
  await application(A, g5, 'SUBMITTED');
  await application(A, g5, 'APPROVED');
  await application(A, g5, 'REJECTED'); // decided: not counted
  await application(B, g5b, 'SUBMITTED');

  const employee = (num: string) =>
    p.employee.create({ data: { organizationId: o, campusId: A, employeeNumber: num, firstName: 'Staff', lastName: num, gender: 'FEMALE', employmentType: 'PERMANENT', status: 'ACTIVE', joinDate: day(addDays(today, -300)) } });
  const e1 = await employee('E-1');
  const e2 = await employee('E-2');
  await employee('E-3'); // not marked yet
  await p.staffAttendance.create({ data: { organizationId: o, campusId: A, employeeId: e1.id, date: day(today), status: 'PRESENT', markedById: hrUser.id } });
  await p.staffAttendance.create({ data: { organizationId: o, campusId: A, employeeId: e2.id, date: day(today), status: 'ABSENT', markedById: hrUser.id } });
  const cl = await p.leaveType.create({ data: { organizationId: o, name: 'Casual leave', code: 'CL', daysPerYear: 10 } });
  const next = addDays(today, 10);
  await p.leaveRequest.create({ data: { organizationId: o, campusId: A, employeeId: e2.id, leaveTypeId: cl.id, startDate: day(next), endDate: day(next), days: 1, reason: 'Appointment', requestedById: hrUser.id } });

  const scale = (await p.gradingScale.create({ data: { organizationId: o, name: 'Standard', passingPercent: 40, isDefault: true } })).id;
  const exam = (name: string, status: 'DRAFT' | 'SCHEDULED', start: number, end: number) =>
    p.exam.create({ data: { organizationId: o, campusId: A, academicYearId: year, gradingScaleId: scale, name, type: 'MIDTERM', startDate: day(addDays(today, start)), endDate: day(addDays(today, end)), status, createdById: teacherUser.id } });
  await exam('Mid-term', 'SCHEDULED', 5, 9);
  await exam('Monthly test', 'SCHEDULED', -1, 0); // still running today
  await exam('Old test', 'SCHEDULED', -20, -15); // over
  await exam('Draft finals', 'DRAFT', 30, 35); // not scheduled
});
afterAll(() => t.close());

describe('dashboard: today', () => {
  it('gives a campus admin campus-wide figures for today, without payroll', async () => {
    const res = await campusAdmin.get('/dashboard/today');
    expect(res.status).toBe(200);
    expect(res.body.today).toBe(today);
    expect(res.body.attendance).toEqual({ campus: { marked: 2, absent: 1, rate: 50, sectionsMarked: 1, sectionsTotal: 2 }, mySections: null });
    expect(res.body.admissions).toEqual({ submitted: 1, underReview: 0, readyToAdmit: 1, waitlisted: 0 });
    expect(res.body.staff).toEqual({ employees: 3, marked: 2, present: 1, absent: 1, onLeave: 0 });
    expect(res.body.leave).toEqual({ pending: 1 });
    expect(res.body.payroll).toBeNull();
    expect(res.body.exams.map((e: { name: string }) => e.name)).toEqual(['Monthly test', 'Mid-term']);
    expect(res.body.exams[1]).toMatchObject({ type: 'MIDTERM', campus: { name: expect.any(String) }, startDate: addDays(today, 5) });
  });

  it('gives a teacher their own sections to mark instead of campus totals', async () => {
    const res = await teacher.get('/dashboard/today');
    expect(res.status).toBe(200);
    expect(res.body.attendance).toEqual({ campus: null, mySections: [{ id: expect.any(String), name: 'Grade 5 – A', students: 2, marked: 2 }] });
    expect(res.body.admissions).toBeNull();
    expect(res.body.staff).toBeNull();
    expect(res.body.leave).toBeNull();
    expect(res.body.payroll).toBeNull();
    expect(res.body.exams).toHaveLength(2);
  });

  it('follows the campus switcher and each role’s permissions', async () => {
    const b = await orgAdmin.get('/dashboard/today').set('x-campus-id', org.campuses.b);
    expect(b.body.admissions).toEqual({ submitted: 1, underReview: 0, readyToAdmit: 0, waitlisted: 0 });
    expect(b.body.attendance.campus).toMatchObject({ marked: 0, rate: null, sectionsTotal: 0 });
    expect(b.body.exams).toEqual([]);
    expect(b.body.payroll).toEqual({ latest: null, drafts: 0 });

    const h = await hr.get('/dashboard/today');
    expect(h.body).toMatchObject({ attendance: null, admissions: null, exams: null, staff: { employees: 3 }, leave: { pending: 1 }, payroll: { latest: null, drafts: 0 } });

    const acc = await accountant.get('/dashboard/today');
    expect(acc.status).toBe(200);
    expect(acc.body).toMatchObject({ attendance: null, admissions: null, staff: null, leave: null, payroll: null, exams: null });
  });
});
