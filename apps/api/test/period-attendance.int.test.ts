import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // campus admin: full campus scope, student_attendance:*
let t1: Client; // teaches Mathematics in section A (period 1 by the timetable)
let t2: Client; // teaches English in section A (period 2 by the timetable)
let today = '';
const ids = {} as Record<'year' | 'shift' | 'p1' | 'p2' | 'brk' | 'g5' | 'secA' | 'secB' | 'mth' | 'eng' | 's1' | 's2' | 's3' | 'b1' | 't1' | 't2', string>;
const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  today = todayIso();
  const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
  admin = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: A }])).email);
  const u1 = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  const u2 = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  ids.t1 = u1.id;
  ids.t2 = u2.id;
  t1 = await loginAs(t.app, u1.email);
  t2 = await loginAs(t.app, u2.email);

  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.shift = (await p.shift.create({ data: { organizationId: o, campusId: A, name: 'Morning', code: 'MOR', startTime: '08:00', endTime: '10:00', workingDays: [...WEEKDAYS] } })).id;
  const period = async (name: string, kind: 'LESSON' | 'BREAK', start: string, end: string, sortOrder: number) =>
    (await p.periodDefinition.create({ data: { organizationId: o, campusId: A, shiftId: ids.shift, name, kind, startTime: start, endTime: end, sortOrder } })).id;
  ids.p1 = await period('Period 1', 'LESSON', '08:00', '08:40', 1);
  ids.brk = await period('Break', 'BREAK', '08:40', '09:00', 2);
  ids.p2 = await period('Period 2', 'LESSON', '09:00', '09:40', 3);
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', shiftId: ids.shift } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', shiftId: ids.shift } })).id;
  ids.mth = (await p.subject.create({ data: { organizationId: o, code: 'MTH', name: 'Mathematics' } })).id;
  ids.eng = (await p.subject.create({ data: { organizationId: o, code: 'ENG', name: 'English' } })).id;
  await p.teachingAssignment.createMany({
    data: [
      { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.mth, teacherId: u1.id },
      { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.eng, teacherId: u2.id },
    ],
  });
  for (const [key, section, roll] of [['s1', 'secA', 1], ['s2', 'secA', 2], ['s3', 'secA', 3], ['b1', 'secB', 1]] as const) {
    ids[key] = (await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `P-${key}`, firstName: key.toUpperCase(), lastName: 'Pupil', gender: 'MALE', dateOfBirth: d(-4000), admissionDate: d(-100) } })).id;
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: ids[key], academicYearId: ids.year, classId: ids.g5, sectionId: ids[section], rollNumber: roll, startDate: d(-100) } });
  }
  // A published timetable: period 1 is T1's Mathematics and period 2 is T2's English in section A, every day.
  const tt = await p.timetable.create({
    data: {
      organizationId: o,
      campusId: A,
      academicYearId: ids.year,
      number: 'TT-TEST-0001',
      name: 'Main',
      solverStatus: 'OPTIMAL',
      solveMs: 1,
      lessonCount: 14,
      createdById: u1.id,
      entries: {
        create: WEEKDAYS.flatMap((weekday) => [
          { sectionId: ids.secA, subjectId: ids.mth, teacherId: u1.id, periodId: ids.p1, weekday },
          { sectionId: ids.secA, subjectId: ids.eng, teacherId: u2.id, periodId: ids.p2, weekday },
        ]),
      },
    },
  });
  await p.timetable.update({ where: { id: tt.id }, data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: u1.id } });
  await p.holiday.create({ data: { organizationId: o, campusId: null, name: 'Founders Day', startDate: d(-3), endDate: d(-3) } });
  // Align with the organization's "today" (its time zone may be ahead of UTC).
  today = (await admin.get(`/attendance/sections/${ids.secA}/periods?date=${todayIso()}`)).body.today;
});
afterAll(() => t.close());

const records = (status: Record<string, string>) => Object.entries(status).map(([k, s]) => ({ studentId: ids[k as keyof typeof ids], status: s }));

describe('period-wise attendance', () => {
  it('lists the day’s lesson periods with their lessons; teachers may mark only the periods they teach', async () => {
    const plan = await t1.get(`/attendance/sections/${ids.secA}/periods?date=${today}`);
    expect(plan.status).toBe(200);
    expect(plan.body.timetable).toEqual({ number: 'TT-TEST-0001' });
    expect(plan.body.periods.map((x: { name: string }) => x.name)).toEqual(['Period 1', 'Period 2']); // no break
    expect(plan.body.periods.map((x: { canMark: boolean }) => x.canMark)).toEqual([true, false]);
    expect(plan.body.periods[0].lesson).toEqual({ subject: { name: 'Mathematics', code: 'MTH' }, teacher: { firstName: 'Test', lastName: 'User' } });
    expect(plan.body.periods[1].blockedReason).toMatch(/another teacher/);

    expect((await t1.put(`/attendance/sections/${ids.secA}/periods/${ids.p2}`, { date: today, records: records({ s1: 'PRESENT' }) })).status).toBe(403);
    expect((await t1.get(`/attendance/sections/${ids.secB}/periods?date=${today}`)).status).toBe(404); // not their section
    expect((await t1.put(`/attendance/sections/${ids.secB}/periods/${ids.p1}`, { date: today, records: records({ b1: 'PRESENT' }) })).status).toBe(404);
    // Admins with full campus scope may mark any lesson period, including sections without timetabled lessons.
    expect((await admin.put(`/attendance/sections/${ids.secB}/periods/${ids.p1}`, { date: today, records: records({ b1: 'ABSENT' }) })).status).toBe(200);

    const saved = await t1.put(`/attendance/sections/${ids.secA}/periods/${ids.p1}`, { date: today, records: records({ s1: 'PRESENT', s2: 'ABSENT', s3: 'LATE' }) });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ created: 3, updated: 0 });
    expect((await t2.put(`/attendance/sections/${ids.secA}/periods/${ids.p2}`, { date: today, records: records({ s1: 'ABSENT', s2: 'ABSENT', s3: 'PRESENT' }) })).status).toBe(200);
    const lessons = await t1.get(`/attendance/my-lessons?date=${today}`);
    expect(lessons.body.lessons).toMatchObject([{ sectionId: ids.secA, periodId: ids.p1, subject: { name: 'Mathematics' }, marked: 3 }]);
  });

  it('keeps one mark per student and period, beside (not instead of) the daily mark', async () => {
    const again = await t1.put(`/attendance/sections/${ids.secA}/periods/${ids.p1}`, { date: today, records: records({ s1: 'PRESENT', s2: 'ABSENT', s3: 'LATE' }) });
    expect(again.body).toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    expect((await admin.put(`/attendance/sections/${ids.secA}`, { date: today, records: records({ s1: 'PRESENT', s2: 'ABSENT', s3: 'PRESENT' }) })).status).toBe(200);
    const rows = await t.prisma.studentAttendance.findMany({ where: { studentId: ids.s1, date: new Date(`${today}T00:00:00Z`) } });
    expect(rows.map((r) => r.periodId).sort()).toEqual([ids.p1, ids.p2, null].sort());
    const first = rows.find((r) => r.periodId === ids.p1)!;
    const { id: _id, ...copy } = first;
    await expect(t.prisma.studentAttendance.create({ data: copy })).rejects.toThrow(); // student_attendance_period_unique
    // The daily register (and so every report) counts daily marks only.
    const daily = await admin.get(`/attendance/sections/${ids.secA}?date=${today}`);
    expect(daily.body.summary.marked).toBe(3);
    // A break or another shift's period is not a lesson period of the section.
    expect((await admin.put(`/attendance/sections/${ids.secA}/periods/${ids.brk}`, { date: today, records: records({ s1: 'PRESENT' }) })).status).toBe(404);
    const register = await t1.get(`/attendance/sections/${ids.secA}/periods/${ids.p1}?date=${today}`);
    expect(register.body).toMatchObject({ isMarked: true, canMark: true, canEdit: true, period: { name: 'Period 1' }, lesson: { subject: { name: 'Mathematics' } } });
    expect(register.body.students.map((s: { daily: string | null; attendance: { status: string } }) => [s.attendance.status, s.daily])).toEqual([['PRESENT', 'PRESENT'], ['ABSENT', 'ABSENT'], ['LATE', 'PRESENT']]);
  });

  it('reports who missed which periods, and who missed a lesson while present for the day', async () => {
    const report = await t2.get(`/attendance/sections/${ids.secA}/period-report?date=${today}`);
    expect(report.status).toBe(200);
    const by = Object.fromEntries(report.body.students.map((s: { id: string; missed: string[]; missedWhilePresent: boolean; daily: string }) => [s.id, [s.daily, s.missed, s.missedWhilePresent]]));
    expect(by[ids.s1]).toEqual(['PRESENT', [ids.p2], true]);
    expect(by[ids.s2]).toEqual(['ABSENT', [ids.p1, ids.p2], false]);
    expect(by[ids.s3]).toEqual(['PRESENT', [], false]);
    expect(report.body.summary).toMatchObject({ enrolled: 3, periodsMarked: 2, studentsWhoMissed: 2, missedWhilePresent: 1 });
  });

  it('refuses holidays and future dates', async () => {
    const holiday = await t1.put(`/attendance/sections/${ids.secA}/periods/${ids.p1}`, { date: addDays(today, -3), records: records({ s1: 'PRESENT' }) });
    expect(holiday.status).toBe(400);
    expect(holiday.body.message).toMatch(/Founders Day/);
    expect((await t1.put(`/attendance/sections/${ids.secA}/periods/${ids.p1}`, { date: addDays(today, 2), records: records({ s1: 'PRESENT' }) })).status).toBe(400);
    expect((await t1.get(`/attendance/sections/${ids.secA}/periods?date=${addDays(today, -3)}`)).body.periods.every((x: { canMark: boolean }) => !x.canMark)).toBe(true);
  });

  it('changes to a past day need student_attendance:edit or a correction', async () => {
    const past = addDays(today, -1);
    const url = `/attendance/sections/${ids.secA}/periods/${ids.p1}`;
    expect((await t1.put(url, { date: past, records: records({ s1: 'PRESENT' }) })).body).toMatchObject({ created: 1 }); // late entry is allowed
    const change = await t1.put(url, { date: past, records: records({ s1: 'ABSENT' }) });
    expect(change.status).toBe(403);
    expect(change.body.message).toMatch(/correction/);
    expect((await admin.put(url, { date: past, records: records({ s1: 'ABSENT' }) })).body).toMatchObject({ updated: 1 });
    // The correction flow works for period marks too.
    const record = await t.prisma.studentAttendance.findFirstOrThrow({ where: { studentId: ids.s1, periodId: ids.p1, date: new Date(`${past}T00:00:00Z`) } });
    expect((await t1.post('/attendance/corrections', { attendanceId: record.id, requestedStatus: 'PRESENT', reason: 'Was in the lab' })).status).toBe(201);
    const list = await admin.get('/attendance/corrections?status=PENDING');
    expect(list.body.items[0].attendance.period).toEqual({ name: 'Period 1' });
    const audit = await t.prisma.auditLog.findFirst({ where: { organizationId: org.organizationId, action: 'ATTENDANCE_MARKED', summary: { contains: 'Period 1 (Mathematics)' } } });
    expect(audit).not.toBeNull();
  });
});
