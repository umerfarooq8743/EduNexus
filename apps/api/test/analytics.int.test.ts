import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client.js';
import { addDays, todayIso } from '../src/common/dates.js';
import { summaryFacts, type OverviewForSummary } from '../src/modules/analytics/ai-summary.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let principal: Client; // campus A, has fees:view
let vicePrincipal: Client; // campus A, no fees:view
let teacher: Client; // assigned to Grade 5 – A only
let adminB: Client; // campus B
let accountant: Client; // no analytics:view
let orgAdmin: Client; // every campus, every module
const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'g5' | 'secA' | 'secB' | 'secC' | 'scale' | 'exam' | 'pub' | 'examB' | 'pubB', string>;
const s = {} as Record<'ali' | 'bina' | 'chand' | 'dawood' | 'esha', string>;

interface Row {
  student: { id: string; name: string; admissionNumber: string };
  section: { name: string };
  score: number;
  level: string;
  attendance: number | null;
  factors: { key: string; label: string; points: number }[];
}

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
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: B }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);

  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: '2026–27', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A' } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B' } })).id;
  const g5b = (await p.schoolClass.create({ data: { organizationId: o, campusId: B, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secC = (await p.section.create({ data: { organizationId: o, campusId: B, classId: g5b, name: 'A', code: 'A' } })).id;
  const math = (await p.subject.create({ data: { organizationId: o, code: 'MTH', name: 'Mathematics' } })).id;
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: math, teacherId: teacherUser.id } });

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

  // 20 days of daily attendance: Ali is absent on 12 of them (40%), everyone else is present.
  const rows: Prisma.StudentAttendanceCreateManyInput[] = [];
  for (const [key, id] of Object.entries(s)) {
    const e = enrollment[id]!;
    for (let i = 2; i <= 21; i++) {
      rows.push({ organizationId: o, campusId: e.campusId, sectionId: e.sectionId, studentId: id, enrollmentId: e.id, date: d(-i), status: (key === 'ali' && i <= 13 ? 'ABSENT' : 'PRESENT'), markedById: teacherUser.id });
    }
  }
  await p.studentAttendance.createMany({ data: rows });

  ids.scale = (await p.gradingScale.create({ data: { organizationId: o, name: 'Standard', passingPercent: 40, isDefault: true } })).id;
  const exam = async (campusId: string) =>
    (await p.exam.create({ data: { organizationId: o, campusId, academicYearId: ids.year, gradingScaleId: ids.scale, name: 'Mid-term', startDate: d(-30), endDate: d(-25), status: 'PUBLISHED', createdById: principalUser.id } })).id;
  ids.exam = await exam(A);
  ids.examB = await exam(B);
  ids.pub = (await p.examPublication.create({ data: { organizationId: o, campusId: A, examId: ids.exam, publishedById: principalUser.id } })).id;
  ids.pubB = (await p.examPublication.create({ data: { organizationId: o, campusId: B, examId: ids.examB, publishedById: principalUser.id } })).id;
  const result = async (key: keyof typeof s, math: number, english: number) => {
    const e = enrollment[s[key]]!;
    const subject = (code: string, name: string, obtained: number) => ({ paperId: code, subjectName: name, subjectCode: code, maxMarks: 100, passMarks: 40, obtained, isAbsent: false, percentage: obtained, grade: null, isPass: obtained >= 40 });
    const pct = (math + english) / 2;
    await p.examResult.create({
      data: {
        organizationId: o,
        campusId: e.campusId,
        publicationId: e.campusId === A ? ids.pub : ids.pubB,
        examId: e.campusId === A ? ids.exam : ids.examB,
        studentId: s[key],
        classId: e.classId,
        sectionId: e.sectionId,
        totalObtained: math + english,
        totalMax: 200,
        percentage: pct,
        isPass: math >= 40 && english >= 40,
        subjects: [subject('MTH', 'Mathematics', math), subject('ENG', 'English', english)],
      },
    });
  };
  await result('ali', 20, 40); // 30% overall, failed Mathematics
  await result('bina', 80, 80);
  await result('chand', 70, 80);
  await result('dawood', 60, 80);
  await result('esha', 50, 70);

  // Chand has a voucher 40 days overdue.
  await p.feeVoucher.create({
    data: {
      organizationId: o, campusId: A, academicYearId: ids.year, studentId: s.chand, sectionId: ids.secA, classId: ids.g5, number: 'FV-T-1',
      period: addDays(today, -70).slice(0, 7), issueDate: d(-70), dueDate: d(-40), grossAmount: 5000, concessionAmount: 0, netAmount: 5000, createdById: principalUser.id,
    },
  });
});
afterAll(() => t.close());

describe('performance analytics', () => {
  it('ranks campus students by the rules-based risk score and explains each score', async () => {
    const res = await principal.get('/analytics/at-risk');
    expect(res.status).toBe(200);
    expect(res.body.year.name).toBe('2026–27');
    expect(res.body.summary).toMatchObject({ HIGH: 1, MEDIUM: 0, LOW: 3, total: 4 });
    const items = res.body.items as Row[];
    expect(items.map((r) => r.student.name)).not.toContain('Esha Zafar'); // campus B
    const ali = items[0]!;
    expect(ali.student.name).toBe('Ali Zafar');
    expect(ali.section.name).toBe('Grade 5 – A');
    expect(ali.level).toBe('HIGH');
    expect(ali.attendance).toBe(40);
    expect(ali.factors.map((f) => f.key).sort()).toEqual(['attendance', 'below_section', 'failed']);
    expect(ali.score).toBe(ali.factors.reduce((a, f) => a + f.points, 0));
    // Fees appear for a principal (fees:view) …
    const chand = items.find((r) => r.student.name === 'Chand Zafar')!;
    expect(chand.factors.map((f) => f.key)).toEqual(['fees']);
    expect(chand.score).toBe(10);
  });

  it('leaves fees out for viewers who may not see them', async () => {
    const res = await vicePrincipal.get('/analytics/at-risk');
    expect(res.status).toBe(200);
    const chand = (res.body.items as Row[]).find((r) => r.student.name === 'Chand Zafar')!;
    expect(chand.factors).toEqual([]);
    expect(chand.score).toBe(0);
  });

  it('keeps teachers to their sections and campuses to their own students', async () => {
    const mine = await teacher.get('/analytics/at-risk');
    expect(mine.status).toBe(200);
    expect((mine.body.items as Row[]).map((r) => r.student.name).sort()).toEqual(['Ali Zafar', 'Bina Zafar', 'Chand Zafar']);
    const other = await teacher.get(`/analytics/at-risk?sectionId=${ids.secB}`);
    expect(other.body.total).toBe(0);

    const b = await adminB.get('/analytics/at-risk');
    expect((b.body.items as Row[]).map((r) => r.student.name)).toEqual(['Esha Zafar']);
    expect((await principal.get(`/analytics/at-risk?sectionId=${ids.secC}`)).body.total).toBe(0);

    expect((await accountant.get('/analytics/at-risk')).status).toBe(403);
    expect((await accountant.get('/analytics/overview')).status).toBe(403);
  });

  it('filters by level and search, and validates input', async () => {
    const high = await principal.get('/analytics/at-risk?level=HIGH');
    expect((high.body.items as Row[]).map((r) => r.student.name)).toEqual(['Ali Zafar']);
    const search = await principal.get('/analytics/at-risk?search=an-4');
    expect((search.body.items as Row[]).map((r) => r.student.name)).toEqual(['Dawood Zafar']);
    const paged = await principal.get('/analytics/at-risk?pageSize=2&page=2');
    expect(paged.body.items).toHaveLength(2);
    expect(paged.body.total).toBe(4);
    expect((await principal.get('/analytics/at-risk?level=URGENT')).status).toBe(400);
    expect((await principal.get('/analytics/at-risk?sectionId=nope')).status).toBe(400);
  });

  it('compares sections and ranks subjects by difficulty', async () => {
    const res = await principal.get('/analytics/overview');
    expect(res.status).toBe(200);
    expect(res.body.students).toBe(4);
    expect(res.body.levels).toEqual({ HIGH: 1, MEDIUM: 0, LOW: 3 });
    expect(res.body.aiSummaryAvailable).toBe(false);
    const [a, b] = res.body.sections;
    expect(a).toMatchObject({ section: { name: 'Grade 5 – A' }, students: 3, averageScore: 61.7, passRate: 66.7, attendance: 80, highRisk: 1 });
    expect(b).toMatchObject({ section: { name: 'Grade 5 – B' }, students: 1, averageScore: 70, passRate: 100, attendance: 100, highRisk: 0 });
    expect(res.body.subjects.map((x: { code: string }) => x.code)).toEqual(['MTH', 'ENG']);
    expect(res.body.subjects[0]).toMatchObject({ name: 'Mathematics', students: 4, averageScore: 57.5, passRate: 75 });
    expect(res.body.topFactors[0]).toMatchObject({ count: 1 });

    const teacherView = await teacher.get('/analytics/overview');
    expect(teacherView.body.sections.map((x: { section: { name: string } }) => x.section.name)).toEqual(['Grade 5 – A']);
  });

  it('sends no names or ids to the AI provider and refuses honestly without credentials', async () => {
    const overview = (await principal.get('/analytics/overview')).body as OverviewForSummary;
    const facts = JSON.stringify(summaryFacts(overview));
    for (const name of ['Ali', 'Bina', 'Chand', 'Dawood', 'Zafar', 'AN-1']) expect(facts).not.toContain(name);
    expect(facts).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(facts).toContain('Grade 5 – A');
    expect(facts).toContain('Mathematics');

    const res = await principal.post('/analytics/summary', {});
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/AI summaries are turned off/);
    expect((await accountant.post('/analytics/summary', {})).status).toBe(403);
  });

  it('compares campuses from live records, showing only the figures each viewer may see', async () => {
    const res = await orgAdmin.get('/analytics/campuses').set('x-campus-id', 'all');
    expect(res.status).toBe(200);
    expect(res.body.academicYear.name).toBe('2026–27');
    expect(res.body.to).toBe(today);
    expect(Object.values(res.body.available).every(Boolean)).toBe(true);
    const [a, b] = res.body.campuses as Record<string, unknown>[];
    expect(res.body.campuses).toHaveLength(2);
    // Campus A: 4 students; Ali absent 12 of 20 days → 68 / 80 = 85%; results 30, 80, 75, 70 → 63.8%, 3 of 4 passed.
    expect(a).toMatchObject({
      enrollment: { activeStudents: 4, enrolledThisYear: 4, left: 0, retention: 100 },
      admissions: { applications: 0, admitted: 0, conversion: null },
      attendance: { rate: 85, markedDays: 80 },
      academics: { results: 4, average: 63.8, passRate: 75 },
      fees: { billed: 5000, paid: 0, collectionRate: 0, outstanding: 5000, overdue: 5000, collectedInRange: 0 },
      staff: { activeEmployees: 0 },
      staffAttendance: { rate: null, markedDays: 0 },
      payroll: { runs: 0, gross: 0, net: 0 },
    });
    expect(b).toMatchObject({ enrollment: { activeStudents: 1 }, attendance: { rate: 100 }, academics: { results: 1, average: 60, passRate: 100 }, fees: { billed: 0, collectionRate: null } });

    // A withdrawn student lowers retention.
    await t.prisma.student.update({ where: { id: s.dawood }, data: { status: 'WITHDRAWN' } });
    const after = await orgAdmin.get('/analytics/campuses').set('x-campus-id', 'all');
    expect(after.body.campuses[0].enrollment).toMatchObject({ activeStudents: 3, left: 1, retention: 75 });
    await t.prisma.student.update({ where: { id: s.dawood }, data: { status: 'ACTIVE' } });
  });

  it('limits the comparison to the viewer’s campuses and modules', async () => {
    const res = await principal.get('/analytics/campuses');
    expect(res.status).toBe(200);
    expect(res.body.campuses).toHaveLength(1);
    expect(res.body.available).toMatchObject({ fees: true, payroll: false });
    expect(res.body.campuses[0].payroll).toBeNull();
    const vp = await vicePrincipal.get('/analytics/campuses');
    expect(vp.body.available.fees).toBe(false);
    expect(vp.body.campuses[0].fees).toBeNull();
    expect(vp.body.campuses[0].academics.average).toBe(63.8);
    // Section-limited teachers get no campus totals.
    const tr = await teacher.get('/analytics/campuses');
    expect(tr.status).toBe(200);
    expect(tr.body.campuses).toEqual([]);
    expect((await accountant.get('/analytics/campuses')).status).toBe(403);
    // Date range: nothing marked in the last day, so attendance has no rate.
    const narrow = await orgAdmin.get(`/analytics/campuses?from=${today}&to=${today}`).set('x-campus-id', 'all');
    expect(narrow.body.campuses[0].attendance).toEqual({ rate: null, markedDays: 0 });
    expect((await orgAdmin.get(`/analytics/campuses?from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
    expect((await orgAdmin.get('/analytics/campuses?academicYearId=00000000-0000-7000-8000-000000000000')).status).toBe(404);
  });
});
