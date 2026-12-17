import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let controller: Client; // examination controller, campus A (exams:*, marks:* incl. approve, no results:approve)
let teacher: Client; // teaches Mathematics in Grade 5 – A only
let principal: Client; // marks:approve, results:*
let adminB: Client; // campus administrator, campus B
let receptionist: Client; // no assessment permissions

const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'scale' | 'g5' | 'secA' | 'secB' | 'math' | 'eng' | 'exam' | 'mathPaper' | 'engPaper', string>;
const s: Record<'s1' | 's2' | 's3' | 's4' | 's5', string> = { s1: '', s2: '', s3: '', s4: '', s5: '' };

const sheetUrl = (paper: 'mathPaper' | 'engPaper', section: 'secA' | 'secB') => `/marks/sheets/${ids[paper]}/${ids[section]}`;
const mark = (studentId: string, marksObtained: number | null, isAbsent = false) => ({ studentId, marksObtained, isAbsent });

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;

  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.scale = (
    await p.gradingScale.create({
      data: {
        organizationId: o,
        name: 'Standard',
        passingPercent: 40,
        isDefault: true,
        bands: {
          create: [
            { grade: 'A', minPercent: 80, maxPercent: 100, gradePoint: 4, remark: 'Excellent' },
            { grade: 'B', minPercent: 60, maxPercent: 79.99, gradePoint: 3, remark: 'Good' },
            { grade: 'C', minPercent: 40, maxPercent: 59.99, gradePoint: 2, remark: 'Satisfactory' },
            { grade: 'F', minPercent: 0, maxPercent: 39.99, gradePoint: 0, isPassing: false, remark: 'Needs improvement' },
          ],
        },
      },
    })
  ).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', capacity: 30 } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', capacity: 30 } })).id;
  ids.math = (await p.subject.create({ data: { organizationId: o, name: 'Mathematics', code: 'MATH' } })).id;
  ids.eng = (await p.subject.create({ data: { organizationId: o, name: 'English', code: 'ENG' } })).id;
  for (const subjectId of [ids.math, ids.eng]) {
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId, periodsPerWeek: 5 } });
  }

  let n = 0;
  const enrollmentOf: Record<string, string> = {};
  const enroll = async (key: keyof typeof s, sectionId: string, firstName: string) => {
    n++;
    const student = await p.student.create({
      data: { organizationId: o, campusId: A, admissionNumber: `T-${n}`, firstName, lastName: 'Test', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(-150) },
    });
    const enrollment = await p.enrollment.create({
      data: { organizationId: o, campusId: A, studentId: student.id, academicYearId: ids.year, classId: ids.g5, sectionId, rollNumber: n, startDate: d(-150) },
    });
    enrollmentOf[student.id] = enrollment.id;
    s[key] = student.id;
  };
  await enroll('s1', ids.secA, 'Amna');
  await enroll('s2', ids.secA, 'Bushra');
  await enroll('s3', ids.secA, 'Comal');
  await enroll('s4', ids.secB, 'Dua');
  await enroll('s5', ids.secB, 'Esha');
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.math, teacherId: teacherUser.id } });
  // Attendance for the report card: 3 present + 1 absent = 75%.
  for (const [offset, status] of [[-20, 'PRESENT'], [-19, 'PRESENT'], [-18, 'ABSENT'], [-17, 'PRESENT']] as const) {
    await p.studentAttendance.create({ data: { organizationId: o, campusId: A, studentId: s.s1, enrollmentId: enrollmentOf[s.s1]!, sectionId: ids.secA, date: d(offset), status, markedById: teacherUser.id } });
  }

  controller = await loginAs(t.app, (await createUser(p, org, [{ role: 'examination_controller', campusId: A }])).email);
  teacher = await loginAs(t.app, teacherUser.email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: org.campuses.b }])).email);
  receptionist = await loginAs(t.app, (await createUser(p, org, [{ role: 'receptionist', campusId: A }])).email);
});
afterAll(() => t.close());

describe('exam setup', () => {
  const exam = () => ({ campusId: org.campuses.a, academicYearId: ids.year, gradingScaleId: ids.scale, name: 'Mid-term', type: 'MIDTERM', startDate: addDays(today, -10), endDate: addDays(today, -5) });

  it('validates dates against the academic year and order', async () => {
    expect((await controller.post('/exams', { ...exam(), startDate: addDays(today, -300) })).status).toBe(400);
    expect((await controller.post('/exams', { ...exam(), endDate: addDays(today, -12) })).status).toBe(400);
  });

  it('creates an exam and builds papers from the curriculum without duplicates', async () => {
    const res = await controller.post('/exams', exam());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Mid-term', status: 'DRAFT', startDate: addDays(today, -10) });
    ids.exam = res.body.id;
    expect((await controller.post('/exams', exam())).status).toBe(409); // same name, campus and year

    const first = await controller.post(`/exams/${ids.exam}/papers/from-curriculum`, { classIds: [ids.g5], maxMarks: 100, passMarks: 33 });
    expect(first.body).toEqual({ created: 2, skipped: 0 });
    expect((await controller.post(`/exams/${ids.exam}/papers/from-curriculum`, { classIds: [ids.g5], maxMarks: 100, passMarks: 33 })).body).toEqual({ created: 0, skipped: 2 });

    const detail = await controller.get(`/exams/${ids.exam}`);
    const papers = detail.body.papers as { id: string; subject: { code: string }; maxMarks: number }[];
    ids.mathPaper = papers.find((p) => p.subject.code === 'MATH')!.id;
    ids.engPaper = papers.find((p) => p.subject.code === 'ENG')!.id;
    expect(papers[0]!.maxMarks).toBe(100); // Decimal presented as a number

    expect((await controller.patch(`/exams/${ids.exam}/papers/${ids.mathPaper}`, { maxMarks: 50, passMarks: 60 })).status).toBe(400);
    expect((await controller.patch(`/exams/${ids.exam}/papers/${ids.mathPaper}`, { maxMarks: 50, passMarks: 17 })).body).toMatchObject({ maxMarks: 50, passMarks: 17 });
    expect((await controller.patch(`/exams/${ids.exam}/papers/${ids.mathPaper}`, { paperDate: addDays(today, 3) })).status).toBe(400); // outside the exam
  });

  it('rejects papers for subjects outside the curriculum', async () => {
    const art = await t.prisma.subject.create({ data: { organizationId: org.organizationId, name: 'Art', code: 'ART' } });
    const res = await controller.post(`/exams/${ids.exam}/papers`, { classId: ids.g5, subjectId: art.id, maxMarks: 50, passMarks: 20 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/curriculum/);
  });

  it('enforces permissions and campus isolation', async () => {
    expect((await teacher.post('/exams', exam())).status).toBe(403);
    expect((await receptionist.get('/exams')).status).toBe(403);
    expect((await adminB.get(`/exams/${ids.exam}`)).status).toBe(404);
    expect((await teacher.get(`/exams/${ids.exam}`)).status).toBe(200); // teachers may view exams
  });

  it('keeps marks entry closed until the exam is scheduled', async () => {
    expect((await controller.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 10)] })).status).toBe(409);
    expect((await controller.post(`/exams/${ids.exam}/status`, { status: 'SCHEDULED' })).body).toEqual({ id: ids.exam, status: 'SCHEDULED' });
  });
});

describe('marks entry and approval', () => {
  it('shows teachers only the subjects and sections they teach', async () => {
    const res = await teacher.get(`/marks/sheets?examId=${ids.exam}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { subject: { code: string }; sectionName: string }) => `${i.subject.code}-${i.sectionName}`)).toEqual(['MATH-A']);
    expect((await teacher.get(sheetUrl('engPaper', 'secA'))).status).toBe(404);
    expect((await teacher.put(sheetUrl('mathPaper', 'secB'), { records: [mark(s.s4, 10)] })).status).toBe(404);
    const all = await controller.get(`/marks/sheets?examId=${ids.exam}`);
    expect(all.body.items).toHaveLength(4);
    expect(all.body.items[0]).toMatchObject({ enrolled: expect.any(Number), status: null });
  });

  it('validates marks against the maximum and the section roster', async () => {
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 51)] })).status).toBe(400);
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s4, 20)] })).status).toBe(400);
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [{ studentId: s.s1, marksObtained: 20, isAbsent: true }] })).status).toBe(400);
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 20.123)] })).status).toBe(400);
  });

  it('requires every student before submitting, then locks the sheet', async () => {
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 45), mark(s.s2, 30)] })).body).toEqual({ saved: 2, cleared: 0 });
    const missing = await teacher.post(`${sheetUrl('mathPaper', 'secA')}/submit`);
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/1 student/);
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s3, null, true)] })).status).toBe(200);
    const sheet = await teacher.get(sheetUrl('mathPaper', 'secA'));
    expect(sheet.body.students.map((x: { mark: { marksObtained: number | null; isAbsent: boolean } | null }) => x.mark && [x.mark.marksObtained, x.mark.isAbsent])).toEqual([
      [45, false],
      [30, false],
      [null, true],
    ]);
    expect(sheet.body.canReview).toBe(false);
    expect((await teacher.post(`${sheetUrl('mathPaper', 'secA')}/submit`)).body).toEqual({ status: 'SUBMITTED' });
    expect((await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 46)] })).status).toBe(409);
  });

  it('lets only approvers review, never their own submission, and only once', async () => {
    expect((await teacher.post(`${sheetUrl('mathPaper', 'secA')}/review`, { decision: 'APPROVE' })).status).toBe(403);
    expect((await controller.post(`${sheetUrl('mathPaper', 'secA')}/review`, { decision: 'RETURN' })).status).toBe(400); // note required
    expect((await controller.post(`${sheetUrl('mathPaper', 'secA')}/review`, { decision: 'APPROVE' })).body).toEqual({ status: 'APPROVED' });
    expect((await principal.post(`${sheetUrl('mathPaper', 'secA')}/review`, { decision: 'APPROVE' })).status).toBe(409);

    // The controller enters and submits English; approving their own sheet is not allowed.
    await controller.put(sheetUrl('engPaper', 'secA'), { records: [mark(s.s1, 80), mark(s.s2, 60), mark(s.s3, 70)] });
    await controller.post(`${sheetUrl('engPaper', 'secA')}/submit`);
    expect((await controller.post(`${sheetUrl('engPaper', 'secA')}/review`, { decision: 'APPROVE' })).status).toBe(403);
    expect((await principal.post(`${sheetUrl('engPaper', 'secA')}/review`, { decision: 'APPROVE' })).status).toBe(200);
  });

  it('records the workflow in the audit log', async () => {
    const actions = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: 'marks' }, select: { action: true } });
    expect(new Set(actions.map((a) => a.action))).toEqual(new Set(['MARKS_SAVED', 'SUBMIT', 'APPROVE']));
  });
});

describe('results', () => {
  it('refuses to publish until every mark sheet is approved', async () => {
    const res = await principal.post(`/results/exams/${ids.exam}/publish`);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/2 of 4 approved/);
    const readiness = await principal.get(`/results/exams/${ids.exam}/readiness`);
    expect(readiness.body).toMatchObject({ ready: false, sheets: { total: 4, approved: 2, notStarted: 2 } });
  });

  it('previews results with grades, pass rules and competition ranks', async () => {
    for (const [paper, records] of [
      ['mathPaper', [mark(s.s4, 40), mark(s.s5, 30)]],
      ['engPaper', [mark(s.s4, 90), mark(s.s5, 60)]],
    ] as const) {
      await controller.put(sheetUrl(paper, 'secB'), { records });
      await controller.post(`${sheetUrl(paper, 'secB')}/submit`);
      expect((await principal.post(`${sheetUrl(paper, 'secB')}/review`, { decision: 'APPROVE' })).status).toBe(200);
    }
    const res = await principal.get(`/results/exams/${ids.exam}`);
    expect(res.body.published).toBe(false);
    const by = Object.fromEntries(
      (res.body.items as { student: { id: string }; percentage: number; grade: string; isPass: boolean; sectionRank: number; classRank: number }[]).map((r) => [
        r.student.id,
        [r.percentage, r.grade, r.isPass, r.sectionRank, r.classRank],
      ]),
    );
    expect(by[s.s1]).toEqual([83.33, 'A', true, 1, 2]);
    expect(by[s.s2]).toEqual([60, 'B', true, 2, 3]);
    expect(by[s.s3]).toEqual([46.67, 'C', false, 3, 5]); // absent in Mathematics
    expect(by[s.s4]).toEqual([86.67, 'A', true, 1, 1]);
    expect(by[s.s5]).toEqual([60, 'B', true, 2, 3]);
    expect(res.body.summary).toMatchObject({ count: 5, passed: 4, failed: 1, passRate: 80, gradeDistribution: { A: 2, B: 2, C: 1 } });

    const mine = await teacher.get(`/results/exams/${ids.exam}`);
    expect(mine.body.items.map((r: { sectionName: string }) => r.sectionName)).toEqual(['A', 'A', 'A']);
  });

  it('publishes an immutable snapshot and locks marks', async () => {
    expect((await controller.post(`/results/exams/${ids.exam}/publish`)).status).toBe(403); // no results:approve
    const res = await principal.post(`/results/exams/${ids.exam}/publish`);
    expect(res.body).toMatchObject({ students: 5, passed: 4 });
    expect((await principal.post(`/results/exams/${ids.exam}/publish`)).status).toBe(409);

    const published = await teacher.get(`/results/exams/${ids.exam}`);
    expect(published.body.published).toBe(true);
    expect(published.body.items).toHaveLength(3);
    expect((await controller.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s1, 1)] })).status).toBe(409);
    expect((await principal.post(`${sheetUrl('mathPaper', 'secA')}/reopen`, { note: 'Typo' })).status).toBe(409);
    expect((await controller.patch(`/exams/${ids.exam}`, { name: 'Renamed' })).status).toBe(409);
    await expect(t.prisma.examResult.updateMany({ where: { examId: ids.exam }, data: { grade: 'A' } })).rejects.toThrow(/immutable/);
  });

  it('serves student results and a report card from the snapshot', async () => {
    const results = await principal.get(`/results/students/${s.s1}`);
    expect(results.body).toEqual([expect.objectContaining({ percentage: 83.33, grade: 'A', exam: expect.objectContaining({ name: 'Mid-term' }) })]);
    const card = await principal.get(`/report-cards/${ids.exam}/students/${s.s1}`);
    expect(card.status).toBe(200);
    expect(card.body.result).toMatchObject({ totalObtained: 125, totalMax: 150, percentage: 83.33, grade: 'A', remark: 'Excellent', sectionRank: 1, sectionSize: 3, classRank: 2, classSize: 5 });
    expect(card.body.attendance).toMatchObject({ percentage: 75 });
    expect(card.body.result.subjects.map((x: { subjectCode: string; obtained: number }) => [x.subjectCode, x.obtained])).toEqual([
      ['ENG', 80],
      ['MATH', 45],
    ]);
    expect((await teacher.get(`/report-cards/${ids.exam}/students/${s.s4}`)).status).toBe(404); // not their section
    expect((await adminB.get(`/report-cards/${ids.exam}/students/${s.s1}`)).status).toBe(404);
  });

  it('withdraws with a reason, keeps history and can publish again', async () => {
    expect((await principal.post(`/results/exams/${ids.exam}/withdraw`, {})).status).toBe(400);
    expect((await principal.post(`/results/exams/${ids.exam}/withdraw`, { reason: 'Recheck requested' })).body).toEqual({ status: 'SCHEDULED' });
    expect((await principal.get(`/results/exams/${ids.exam}`)).body.published).toBe(false);
    expect((await principal.get(`/report-cards/${ids.exam}/students/${s.s1}`)).status).toBe(404);

    expect((await principal.post(`${sheetUrl('mathPaper', 'secA')}/reopen`, { note: 'Recheck' })).body).toEqual({ status: 'DRAFT' });
    await teacher.put(sheetUrl('mathPaper', 'secA'), { records: [mark(s.s2, 35)] });
    await teacher.post(`${sheetUrl('mathPaper', 'secA')}/submit`);
    await controller.post(`${sheetUrl('mathPaper', 'secA')}/review`, { decision: 'APPROVE' });
    expect((await principal.post(`/results/exams/${ids.exam}/publish`)).status).toBe(200);

    const readiness = await principal.get(`/results/exams/${ids.exam}/readiness`);
    expect(readiness.body.publications).toHaveLength(2);
    expect(readiness.body.publications[1]).toMatchObject({ withdrawReason: 'Recheck requested' });
    const card = await principal.get(`/report-cards/${ids.exam}/students/${s.s2}`);
    expect(card.body.result.percentage).toBe(63.33); // (35 + 60) / 150
  });

  it('blocks marks entry before a paper is held', async () => {
    const future = await controller.post('/exams', {
      campusId: org.campuses.a,
      academicYearId: ids.year,
      gradingScaleId: ids.scale,
      name: 'Final',
      type: 'FINAL',
      startDate: addDays(today, 5),
      endDate: addDays(today, 10),
    });
    const paper = await controller.post(`/exams/${future.body.id}/papers`, { classId: ids.g5, subjectId: ids.math, paperDate: addDays(today, 6), maxMarks: 50, passMarks: 17 });
    expect(paper.status).toBe(201);
    await controller.post(`/exams/${future.body.id}/status`, { status: 'SCHEDULED' });
    const res = await teacher.put(`/marks/sheets/${paper.body.id}/${ids.secA}`, { records: [mark(s.s1, 10)] });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/held/);
  });
});

describe('assignments', () => {
  let assignmentId: string;
  const body = (extra: object = {}) => ({ sectionId: ids.secA, subjectId: ids.math, title: 'Fractions worksheet', assignedDate: today, dueDate: addDays(today, 7), maxMarks: 10, ...extra });

  it('lets teachers set work only for subjects and sections they teach', async () => {
    expect((await teacher.post('/assignments', body({ subjectId: ids.eng }))).status).toBe(403);
    expect((await teacher.post('/assignments', body({ sectionId: ids.secB }))).status).toBe(404);
    expect((await teacher.post('/assignments', body({ dueDate: addDays(today, -1) }))).status).toBe(400);
    const res = await teacher.post('/assignments', body());
    expect(res.status).toBe(201);
    assignmentId = res.body.id;
    expect((await receptionist.get('/assignments')).status).toBe(403);
  });

  it('offers teachers only the section and subjects they teach', async () => {
    const res = await teacher.get('/assignments/options');
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([expect.objectContaining({ sectionId: ids.secA, sectionName: 'A', subjects: [expect.objectContaining({ id: ids.math })] })]);
    expect((await receptionist.get('/assignments/options')).status).toBe(403);
  });

  it('records submissions and grades within the maximum', async () => {
    expect((await teacher.put(`/assignments/${assignmentId}/submissions`, { records: [{ studentId: s.s1, status: 'GRADED', marks: 11 }] })).status).toBe(400);
    expect((await teacher.put(`/assignments/${assignmentId}/submissions`, { records: [{ studentId: s.s4, status: 'SUBMITTED', submittedOn: today }] })).status).toBe(400);
    const ok = await teacher.put(`/assignments/${assignmentId}/submissions`, {
      records: [
        { studentId: s.s1, status: 'GRADED', submittedOn: today, marks: 9, feedback: 'Neat work' },
        { studentId: s.s2, status: 'LATE', submittedOn: today },
      ],
    });
    expect(ok.body).toEqual({ saved: 2 });
    const detail = await teacher.get(`/assignments/${assignmentId}`);
    expect(detail.body.students.map((x: { submission: { status: string; marks: number | null } }) => [x.submission.status, x.submission.marks])).toEqual([
      ['GRADED', 9],
      ['LATE', null],
      ['PENDING', null],
    ]);
    const list = await teacher.get('/assignments');
    expect(list.body.items[0]).toMatchObject({ handedIn: 2, students: 3 });
  });

  it('keeps handed-in work: delete is refused, closing is allowed', async () => {
    expect((await teacher.delete(`/assignments/${assignmentId}`)).status).toBe(409);
    expect((await teacher.patch(`/assignments/${assignmentId}`, { status: 'CLOSED' })).body).toMatchObject({ status: 'CLOSED' });
  });
});
