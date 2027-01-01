import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client.js';
import { addDays, todayIso } from '../src/common/dates.js';
import { AnalyticsHistoryService } from '../src/modules/analytics/analytics-history.service.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let principal: Client; // campus A: analytics view, export and configure; fees:view
let vicePrincipal: Client; // campus A: analytics:view only, no fees
let teacher: Client; // Grade 5 – A only
let exporter: Client; // custom role: analytics view + export, no fees
let sectionExporter: Client; // custom role limited to assigned sections: analytics view + export
let orgAdmin: Client;
const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'g5' | 'secA' | 'secB' | 'secC', string>;
const s = {} as Record<'ali' | 'bina' | 'chand' | 'dawood' | 'esha' | 'evil', string>;

interface Point {
  date: string;
  source: string;
  students: number;
  attendance: number | null;
  averageScore: number | null;
  passRate: number | null;
  highRisk: number;
  needsAttention: number;
  onTrack: number;
  fees: { billed: number; paid: number; collectionRate: number | null; overdue: number } | null;
}

const csvRows = (text: string) => text.replace(/^\uFEFF/, '').trim().split('\r\n');

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const o = org.organizationId;
  const A = org.campuses.a;
  const B = org.campuses.b;
  const p = t.prisma;
  const principalUser = await createUser(p, org, [{ role: 'principal', campusId: A }]);
  principal = await loginAs(t.app, principalUser.email);
  vicePrincipal = await loginAs(t.app, (await createUser(p, org, [{ role: 'vice_principal', campusId: A }])).email);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  teacher = await loginAs(t.app, teacherUser.email);
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
  const role = async (name: string, dataScope: 'CAMPUS' | 'ASSIGNED_SECTIONS') =>
    (
      await p.role.create({
        data: { organizationId: o, name, dataScope, permissions: { createMany: { data: [{ permissionKey: 'analytics:view' }, { permissionKey: 'analytics:export' }] } } },
      })
    ).id;
  exporter = await loginAs(t.app, (await createUser(p, org, [{ role: await role('Analyst', 'CAMPUS'), campusId: A }])).email);
  const sectionUser = await createUser(p, org, [{ role: await role('Section analyst', 'ASSIGNED_SECTIONS'), campusId: A }]);
  sectionExporter = await loginAs(t.app, sectionUser.email);

  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: '2026–27', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A' } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B' } })).id;
  const g5b = (await p.schoolClass.create({ data: { organizationId: o, campusId: B, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secC = (await p.section.create({ data: { organizationId: o, campusId: B, classId: g5b, name: 'A', code: 'A' } })).id;
  const math = (await p.subject.create({ data: { organizationId: o, code: 'MTH', name: 'Mathematics' } })).id;
  for (const teacherId of [teacherUser.id, sectionUser.id]) {
    await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: math, teacherId } });
  }

  let n = 0;
  const enrollment: Record<string, { id: string; sectionId: string; campusId: string; classId: string }> = {};
  const enroll = async (key: keyof typeof s, campusId: string, classId: string, sectionId: string, firstName: string) => {
    n++;
    const student = await p.student.create({
      data: { organizationId: o, campusId, admissionNumber: `AN-${n}`, firstName, lastName: 'Zafar', gender: 'MALE', dateOfBirth: d(-4000), admissionDate: d(-150) },
    });
    const e = await p.enrollment.create({ data: { organizationId: o, campusId, studentId: student.id, academicYearId: ids.year, classId, sectionId, rollNumber: n, startDate: d(-150) } });
    enrollment[student.id] = { id: e.id, sectionId, campusId, classId };
    s[key] = student.id;
  };
  await enroll('ali', A, ids.g5, ids.secA, 'Ali');
  await enroll('bina', A, ids.g5, ids.secA, 'Bina');
  await enroll('chand', A, ids.g5, ids.secA, 'Chand');
  await enroll('dawood', A, ids.g5, ids.secB, 'Dawood');
  await enroll('esha', B, g5b, ids.secC, 'Esha');
  await enroll('evil', B, g5b, ids.secC, '=HYPERLINK("http://x")');

  // 20 marked days: Ali is absent on 12 of them (40%), everyone else is present.
  const rows: Prisma.StudentAttendanceCreateManyInput[] = [];
  for (const [key, id] of Object.entries(s)) {
    if (key === 'evil') continue;
    const e = enrollment[id]!;
    for (let i = 2; i <= 21; i++) {
      rows.push({ organizationId: o, campusId: e.campusId, sectionId: e.sectionId, studentId: id, enrollmentId: e.id, date: d(-i), status: key === 'ali' && i <= 13 ? 'ABSENT' : 'PRESENT', markedById: teacherUser.id });
    }
  }
  await p.studentAttendance.createMany({ data: rows });

  const scale = (await p.gradingScale.create({ data: { organizationId: o, name: 'Standard', passingPercent: 40, isDefault: true } })).id;
  const exams: Record<string, { exam: string; pub: string }> = {};
  for (const campusId of [A, B]) {
    const exam = (await p.exam.create({ data: { organizationId: o, campusId, academicYearId: ids.year, gradingScaleId: scale, name: 'Mid-term', startDate: d(-30), endDate: d(-25), status: 'PUBLISHED', createdById: principalUser.id } })).id;
    const pub = (await p.examPublication.create({ data: { organizationId: o, campusId, examId: exam, publishedById: principalUser.id } })).id;
    exams[campusId] = { exam, pub };
  }
  const result = async (key: keyof typeof s, mth: number, eng: number) => {
    const e = enrollment[s[key]]!;
    const subject = (code: string, name: string, obtained: number) => ({ paperId: code, subjectName: name, subjectCode: code, maxMarks: 100, passMarks: 40, obtained, isAbsent: false, percentage: obtained, grade: null, isPass: obtained >= 40 });
    await p.examResult.create({
      data: {
        organizationId: o,
        campusId: e.campusId,
        publicationId: exams[e.campusId]!.pub,
        examId: exams[e.campusId]!.exam,
        studentId: s[key],
        classId: e.classId,
        sectionId: e.sectionId,
        totalObtained: mth + eng,
        totalMax: 200,
        percentage: (mth + eng) / 2,
        isPass: mth >= 40 && eng >= 40,
        subjects: [subject('MTH', 'Mathematics', mth), subject('ENG', 'English', eng)],
      },
    });
  };
  await result('ali', 20, 40); // 30%, failed
  await result('bina', 80, 80); // 80%
  await result('chand', 70, 80); // 75%
  await result('dawood', 60, 80); // 70%
  await result('esha', 50, 70);

  // Chand owes 5,000 on a voucher 40 days overdue; campus A billed 5,000 and collected nothing.
  await p.feeVoucher.create({
    data: {
      organizationId: o, campusId: A, academicYearId: ids.year, studentId: s.chand, sectionId: ids.secA, classId: ids.g5, number: 'FV-H-1',
      period: addDays(today, -70).slice(0, 7), issueDate: d(-70), dueDate: d(-40), grossAmount: 5000, concessionAmount: 0, netAmount: 5000, createdById: principalUser.id,
    },
  });
});
afterAll(() => t.close());

describe('analytics history (daily snapshots)', () => {
  it('takes a snapshot on request only with analytics:configure', async () => {
    expect((await vicePrincipal.post('/analytics/snapshots', {})).status).toBe(403);
    expect((await teacher.post('/analytics/snapshots', {})).status).toBe(403);
    expect((await principal.post('/analytics/snapshots', { campusId: org.campuses.b })).status).toBe(404);
    const res = await principal.post('/analytics/snapshots', {});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ date: today, campuses: [{ campus: { id: org.campuses.a, name: 'Campus A' }, sections: 2, students: 4 }] });
    // Taking it again the same day replaces the day's figures instead of adding a second set.
    expect((await principal.post('/analytics/snapshots', {})).status).toBe(201);
    expect(await t.prisma.analyticsSnapshot.count({ where: { campusId: org.campuses.a } })).toBe(3);
    expect(await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, module: 'analytics', action: 'CREATE' } })).toBe(2);
  });

  it('stores the same aggregates as the live overview, and nothing about individual students', async () => {
    const rows = await t.prisma.analyticsSnapshot.findMany({ where: { campusId: org.campuses.a } });
    const campus = rows.find((r) => r.sectionId === null)!;
    const secA = rows.find((r) => r.sectionId === ids.secA)!;
    const secB = rows.find((r) => r.sectionId === ids.secB)!;
    // Section A: (30 + 80 + 75) / 3 = 61.7%, 2 of 3 passed, attendance (40 + 100 + 100) / 3 = 80%.
    expect({ students: secA.students, avg: Number(secA.averageScore), pass: Number(secA.passRate), att: Number(secA.attendanceRate), high: secA.highRisk, low: secA.onTrack }).toEqual({
      students: 3, avg: 61.7, pass: 66.7, att: 80, high: 1, low: 2,
    });
    expect(secB.feesBilled).toBeNull();
    // Campus: (30 + 80 + 75 + 70) / 4 = 63.75 → 63.8%, 3 of 4 passed, attendance 85%. Fees: 5,000 billed, none paid, all overdue.
    expect({ students: campus.students, avg: Number(campus.averageScore), pass: Number(campus.passRate), att: Number(campus.attendanceRate), high: campus.highRisk, medium: campus.needsAttention, low: campus.onTrack }).toEqual({
      students: 4, avg: 63.8, pass: 75, att: 85, high: 1, medium: 0, low: 3,
    });
    expect({ billed: Number(campus.feesBilled), paid: Number(campus.feesPaid), rate: Number(campus.feeCollectionRate), overdue: Number(campus.feesOverdue) }).toEqual({ billed: 5000, paid: 0, rate: 0, overdue: 5000 });
    // The live section figures match.
    const live = await principal.get(`/analytics/overview`);
    const liveA = live.body.sections.find((x: { section: { id: string } }) => x.section.id === ids.secA);
    expect({ avg: liveA.averageScore, pass: liveA.passRate, att: liveA.attendance }).toEqual({ avg: 61.7, pass: 66.7, att: 80 });
    // Aggregates only: no student ids or names anywhere in a stored row.
    const stored = JSON.stringify(rows);
    for (const id of Object.values(s)) expect(stored).not.toContain(id);
    expect(stored).not.toMatch(/Zafar/);
  });

  it('is read-only: no edits, and history older than yesterday can’t be deleted', async () => {
    const old = await t.prisma.analyticsSnapshot.create({
      data: { organizationId: org.organizationId, campusId: org.campuses.a, academicYearId: ids.year, snapshotDate: d(-10), source: 'SCHEDULED', students: 4, attendanceRate: 90, averageScore: 70, passRate: 100, highRisk: 0, needsAttention: 1, onTrack: 3, feesBilled: 5000, feesPaid: 1000, feeCollectionRate: 20, feesOverdue: 0 },
    });
    await expect(t.prisma.analyticsSnapshot.update({ where: { id: old.id }, data: { students: 5 } })).rejects.toThrow(/read-only/);
    await expect(t.prisma.analyticsSnapshot.delete({ where: { id: old.id } })).rejects.toThrow(/cannot be deleted/);
    // Fee figures only on campus totals (CHECK).
    await expect(
      t.prisma.analyticsSnapshot.create({
        data: { organizationId: org.organizationId, campusId: org.campuses.a, sectionId: ids.secA, academicYearId: ids.year, snapshotDate: d(-10), source: 'SCHEDULED', students: 0, highRisk: 0, needsAttention: 0, onTrack: 0, feesBilled: 1, feesPaid: 0, feesOverdue: 0 },
      }),
    ).rejects.toThrow();
  });

  it('shows campus totals to campus-wide viewers, with fees only for fee viewers', async () => {
    const q = `/analytics/history?campusId=${org.campuses.a}`;
    const res = await principal.get(q);
    expect(res.status).toBe(200);
    expect(res.body.target).toMatchObject({ kind: 'campus', campus: { name: 'Campus A' }, section: null });
    expect(res.body.feesVisible).toBe(true);
    const points = res.body.points as Point[];
    expect(points.map((p) => p.date)).toEqual([addDays(today, -10), today]);
    expect(points[1]).toMatchObject({ source: 'MANUAL', students: 4, averageScore: 63.8, passRate: 75, attendance: 85, highRisk: 1, fees: { billed: 5000, paid: 0, collectionRate: 0, overdue: 5000 } });
    expect(points[0]!.fees).toMatchObject({ collectionRate: 20 });

    const vp = await vicePrincipal.get(q);
    expect(vp.status).toBe(200);
    expect(vp.body.feesVisible).toBe(false);
    expect((vp.body.points as Point[]).every((p) => p.fees === null)).toBe(true);
    expect((await principal.get(`/analytics/history?campusId=${org.campuses.b}`)).status).toBe(404);
    expect((await principal.get(`/analytics/history?campusId=${org.campuses.a}&from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
  });

  it('limits teachers to their own sections and never gives them campus totals', async () => {
    expect((await teacher.get(`/analytics/history?campusId=${org.campuses.a}`)).status).toBe(403);
    expect((await teacher.get(`/analytics/history?sectionId=${ids.secB}`)).status).toBe(404);
    expect((await teacher.get(`/analytics/history?sectionId=${ids.secC}`)).status).toBe(404);
    const own = await teacher.get(`/analytics/history?sectionId=${ids.secA}`);
    expect(own.status).toBe(200);
    expect(own.body.target).toMatchObject({ kind: 'section', section: { name: 'Grade 5 – A' } });
    expect(own.body.points).toEqual([expect.objectContaining({ date: today, students: 3, averageScore: 61.7, fees: null })]);
  });

  it('takes the daily snapshot once, after the snapshot hour, without replacing a manual one', async () => {
    const history = t.app.get(AnalyticsHistoryService);
    const before = await t.prisma.analyticsSnapshot.findFirstOrThrow({ where: { campusId: org.campuses.a, sectionId: null, snapshotDate: d(0) } });
    expect(await history.takeDue(new Date(`${today}T10:00:00Z`))).toBe(0); // before 18:00 (UTC organization)
    const evening = new Date(`${today}T20:00:00Z`);
    await history.takeDue(evening);
    const b = await t.prisma.analyticsSnapshot.findMany({ where: { campusId: org.campuses.b, snapshotDate: d(0) } });
    expect(b.find((r) => r.sectionId === null)).toMatchObject({ source: 'SCHEDULED', takenById: null, students: 2 });
    const after = await t.prisma.analyticsSnapshot.findFirstOrThrow({ where: { campusId: org.campuses.a, sectionId: null, snapshotDate: d(0) } });
    expect(after.id).toBe(before.id); // the manual snapshot of campus A was kept
    await history.takeDue(evening);
    expect(await t.prisma.analyticsSnapshot.count({ where: { campusId: org.campuses.b, snapshotDate: d(0) } })).toBe(b.length);
  });
});

describe('analytics export', () => {
  it('needs analytics:export', async () => {
    expect((await vicePrincipal.post('/analytics/export', { view: 'STUDENTS', format: 'CSV' })).status).toBe(403);
    expect((await teacher.post('/analytics/export', { view: 'SECTIONS', format: 'CSV' })).status).toBe(403);
  });

  it('exports what the viewer sees: fee reasons only for fee viewers, and every export is audited', async () => {
    const res = await principal.post('/analytics/export', { view: 'STUDENTS', format: 'CSV' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="analytics-students-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = csvRows(res.text);
    expect(lines[0]).toBe('Student,Admission number,Section,Risk level,Risk score,Attendance (%),Latest result (%),Latest exam,Reasons');
    expect(lines).toHaveLength(5); // four campus A students
    expect(lines[1]).toMatch(/^Ali Zafar,AN-1,Grade 5 – A,High risk,/);
    expect(res.text).toContain('Fees overdue');
    expect(res.text).not.toContain('Esha');

    const noFees = await exporter.post('/analytics/export', { view: 'STUDENTS', format: 'CSV' });
    expect(noFees.status).toBe(200);
    expect(noFees.text).not.toContain('Fees overdue');

    const history = await exporter.post('/analytics/export', { view: 'HISTORY', format: 'CSV', campusId: org.campuses.a });
    expect(csvRows(history.text)[0]).not.toMatch(/Fees/);
    const withFees = await principal.post('/analytics/export', { view: 'HISTORY', format: 'CSV', campusId: org.campuses.a });
    expect(csvRows(withFees.text)[0]).toMatch(/Fees billed,Fees paid,Fees collected \(%\),Fees overdue$/);
    expect(csvRows(withFees.text)).toHaveLength(3);

    const audits = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: 'analytics', action: 'EXPORT' }, orderBy: { createdAt: 'asc' } });
    expect(audits).toHaveLength(4);
    expect(audits[0]!.summary).toBe('Exported Students to watch as CSV (4 rows)');
  });

  it('keeps section-limited exporters to their sections', async () => {
    const res = await sectionExporter.post('/analytics/export', { view: 'STUDENTS', format: 'CSV' });
    expect(res.status).toBe(200);
    const lines = csvRows(res.text);
    expect(lines).toHaveLength(4);
    expect(res.text).not.toContain('Dawood');
    expect((await sectionExporter.post('/analytics/export', { view: 'HISTORY', format: 'CSV', campusId: org.campuses.a })).status).toBe(403);
    const campuses = await sectionExporter.post('/analytics/export', { view: 'CAMPUSES', format: 'CSV' });
    expect(csvRows(campuses.text)).toHaveLength(1); // header only: no campus-wide access anywhere
  });

  it('guards spreadsheet formulas and writes real Excel files', async () => {
    const csv = await orgAdmin.post('/analytics/export', { view: 'STUDENTS', format: 'CSV' });
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"") Zafar"`);
    const xlsx = await orgAdmin.post('/analytics/export', { view: 'SECTIONS', format: 'XLSX' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect((xlsx.body as Buffer).subarray(0, 2).toString('latin1')).toBe('PK');
    const comparison = await orgAdmin.post('/analytics/export', { view: 'CAMPUSES', format: 'CSV' });
    const lines = csvRows(comparison.text);
    expect(lines[0]).toMatch(/^Campus,Active students,/);
    expect(lines.slice(1).map((l) => l.split(',')[0]).sort()).toEqual(['Campus A', 'Campus B']);
  });
});
