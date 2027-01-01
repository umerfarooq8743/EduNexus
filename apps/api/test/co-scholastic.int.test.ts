import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let orgAdmin: Client; // manages the areas (exams:configure organization-wide)
let controller: Client; // exams and marks at campus A; can't configure areas
let principal: Client; // approves grades, publishes
let teacher: Client; // teaches Mathematics in section A only; no report_cards:download
let classTeacher: Client; // class teacher of section A; can download report cards
let adminB: Client; // another campus

const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'scale' | 'g5' | 'secA' | 'secB' | 'math' | 'eng' | 'a1' | 'a2' | 'b1' | 'exam' | 'term' | 'conduct' | 'sports', string>;
type Key = keyof typeof ids;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.scale = (
    await p.gradingScale.create({
      data: { organizationId: o, name: 'Standard', passingPercent: 40, isDefault: true, bands: { create: [{ grade: 'A', minPercent: 80, maxPercent: 100, gradePoint: 4, remark: 'Excellent' }, { grade: 'B', minPercent: 60, maxPercent: 79.99, gradePoint: 3, remark: 'Good' }, { grade: 'C', minPercent: 40, maxPercent: 59.99, gradePoint: 2 }, { grade: 'F', minPercent: 0, maxPercent: 39.99, gradePoint: 0, isPassing: false }] } },
    })
  ).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A' } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B' } })).id;
  for (const [key, name, code] of [['math', 'Mathematics', 'MATH'], ['eng', 'English', 'ENG']] as const) {
    ids[key] = (await p.subject.create({ data: { organizationId: o, name, code } })).id;
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId: ids[key], periodsPerWeek: 5 } });
  }
  for (const [key, section, roll, first] of [['a1', 'secA', 2, 'Ayesha'], ['a2', 'secA', 1, 'Bilal'], ['b1', 'secB', 1, 'Zara']] as const) {
    ids[key] = (await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `CS-${key}`, firstName: first, lastName: 'Khan', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(-150) } })).id;
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: ids[key], academicYearId: ids.year, classId: ids.g5, sectionId: ids[section], rollNumber: roll, startDate: d(-150) } });
  }
  orgAdmin = await loginAs(t.app, (await createUser(p, org, [{ role: 'organization_admin', campusId: null }])).email);
  controller = await loginAs(t.app, (await createUser(p, org, [{ role: 'examination_controller', campusId: A }])).email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.math, teacherId: teacherUser.id } });
  teacher = await loginAs(t.app, teacherUser.email);
  const ctUser = await createUser(p, org, [{ role: 'class_teacher', campusId: A }]);
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: null, teacherId: ctUser.id, isClassTeacher: true } });
  classTeacher = await loginAs(t.app, ctUser.email);
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: org.campuses.b }])).email);

  // Two exams with the same marks, both papers /100: a1 80 + 70 = 75%, a2 60%, b1 50%.
  const marks: [Key, Record<string, Record<string, number>>][] = [
    ['math', { secA: { a1: 80, a2: 60 }, secB: { b1: 50 } }],
    ['eng', { secA: { a1: 70, a2: 60 }, secB: { b1: 50 } }],
  ];
  const exams: string[] = [];
  for (const [name, start] of [['Mid-term', -40], ['Final', -10]] as const) {
    const exam = (await controller.post('/exams', { campusId: A, academicYearId: ids.year, gradingScaleId: ids.scale, name, type: 'OTHER', startDate: addDays(today, start), endDate: addDays(today, start + 2) })).body.id as string;
    const papers: [string, Record<string, Record<string, number>>][] = [];
    for (const [subject, m] of marks) papers.push([(await controller.post(`/exams/${exam}/papers`, { classId: ids.g5, subjectId: ids[subject], maxMarks: 100, passMarks: 40 })).body.id, m]);
    await controller.post(`/exams/${exam}/status`, { status: 'SCHEDULED' });
    for (const [paper, m] of papers) {
      for (const [section, records] of Object.entries(m)) {
        const url = `/marks/sheets/${paper}/${ids[section as Key]}`;
        await controller.put(url, { records: Object.entries(records).map(([s, v]) => ({ studentId: ids[s as Key], marksObtained: v, isAbsent: false })) });
        await controller.post(`${url}/submit`);
        expect((await principal.post(`${url}/review`, { decision: 'APPROVE' })).status).toBe(200);
      }
    }
    expect((await principal.post(`/results/exams/${exam}/publish`)).status).toBe(200);
    exams.push(exam);
  }
  ids.exam = exams[1]!;
  const term = await controller.post('/term-results', { campusId: A, academicYearId: ids.year, gradingScaleId: ids.scale, name: 'Annual result', exams: exams.map((examId) => ({ examId, weight: 50 })) });
  expect(term.status).toBe(201);
  ids.term = term.body.id;
});
afterAll(() => t.close());

const scale = [
  { grade: 'A', descriptor: 'Outstanding' },
  { grade: 'B', descriptor: 'Very good' },
  { grade: 'C', descriptor: 'Good' },
];
const sheetUrl = (section: Key) => `/co-scholastic/term-results/${ids.term}/sections/${ids[section]}`;
const grade = (student: Key, area: Key, g: string | null, remarks?: string) => ({ studentId: ids[student], areaId: ids[area], grade: g, ...(remarks ? { remarks } : {}) });

/** Binary body of a download. */
function pdf(req: ReturnType<Client['post']>) {
  return req.buffer(true).parse((r, done) => {
    const parts: Buffer[] = [];
    r.on('data', (c: Buffer) => parts.push(c)).on('end', () => done(null, Buffer.concat(parts)));
  });
}
/** The text drawn on a pdfkit PDF: inflate each content stream and decode the hex strings of its TJ operators. */
function pdfTextOf(buf: Buffer): string {
  const raw = buf.toString('latin1');
  const out: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1]!, 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const tj of body.matchAll(/\[([^\]]*)\]\s*TJ/g)) out.push([...tj[1]!.matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => Buffer.from(h[1]!, 'hex').toString('latin1')).join(''));
  }
  return out.join('\n');
}
const pageCount = (buf: Buffer) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe('co-scholastic areas', () => {
  it('are configured organization-wide with a valid grade scale', async () => {
    const conduct = { name: 'Conduct', description: 'Behaviour in class and school', sortOrder: 0, grades: scale };
    expect((await controller.post('/co-scholastic/areas', conduct)).status).toBe(403); // campus-level exams access only
    expect((await teacher.post('/co-scholastic/areas', conduct)).status).toBe(403);
    expect((await orgAdmin.post('/co-scholastic/areas', { ...conduct, grades: scale.slice(0, 1) })).status).toBe(400);
    expect((await orgAdmin.post('/co-scholastic/areas', { ...conduct, grades: [...scale, { grade: 'a', descriptor: 'Again' }] })).status).toBe(400);
    expect((await orgAdmin.post('/co-scholastic/areas', { ...conduct, grades: [{ grade: 'A', descriptor: ' ' }, scale[1]] })).status).toBe(400);
    const created = await orgAdmin.post('/co-scholastic/areas', conduct);
    expect(created.status).toBe(201);
    ids.conduct = created.body.id;
    expect((await orgAdmin.post('/co-scholastic/areas', conduct)).status).toBe(409); // same name
    ids.sports = (await orgAdmin.post('/co-scholastic/areas', { name: 'Sports', sortOrder: 1, grades: scale })).body.id;
    const list = await controller.get('/co-scholastic/areas');
    expect(list.status).toBe(200);
    expect(list.body.map((a: { name: string }) => a.name)).toEqual(['Conduct', 'Sports']);
    expect(list.body[0]).toMatchObject({ grades: scale, inUse: false, isActive: true });
  });
});

describe('co-scholastic grades', () => {
  it('are entered by the teachers of the section only', async () => {
    const mine = await teacher.get(`/co-scholastic/term-results/${ids.term}/sheets`);
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((s: { sectionName: string }) => s.sectionName)).toEqual(['A']);
    expect(mine.body.items[0]).toMatchObject({ status: null, students: 2, graded: 0, expected: 4 });
    expect((await principal.get(`/co-scholastic/term-results/${ids.term}/sheets`)).body.items).toHaveLength(2);
    expect((await teacher.get(sheetUrl('secB'))).status).toBe(404);
    expect((await teacher.put(sheetUrl('secB'), { records: [grade('b1', 'conduct', 'A')] })).status).toBe(404);
    expect((await adminB.get(sheetUrl('secA'))).status).toBe(404);
    const sheet = await teacher.get(sheetUrl('secA'));
    expect(sheet.body).toMatchObject({ canEdit: true, canSubmit: false, lockedReason: null, sheet: { status: null } });
    expect(sheet.body.students.map((s: { firstName: string }) => s.firstName)).toEqual(['Bilal', 'Ayesha']); // roll order
  });

  it('validate students, areas and grades', async () => {
    expect((await teacher.put(sheetUrl('secA'), { records: [] })).status).toBe(400);
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('a1', 'conduct', 'A'), grade('a1', 'conduct', 'B')] })).status).toBe(400);
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('a1', 'conduct', 'Z')] })).body.message).toMatch(/Z is not a grade on the Conduct scale/);
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('b1', 'conduct', 'A')] })).status).toBe(400); // section B student
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('a1', 'year', 'A')] })).status).toBe(400); // not an area
    expect((await teacher.post(`${sheetUrl('secA')}/submit`)).status).toBe(400); // nothing entered
  });

  it('follow the submit / return / approve cycle and need every grade', async () => {
    const saved = await teacher.put(sheetUrl('secA'), { records: [grade('a1', 'conduct', 'A', 'Helpful to classmates'), grade('a1', 'sports', 'B'), grade('a2', 'conduct', 'C')] });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ saved: 3, cleared: 0 });
    const missing = await teacher.post(`${sheetUrl('secA')}/submit`);
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/1 grade\(s\) are still missing/);
    await teacher.put(sheetUrl('secA'), { records: [grade('a2', 'sports', 'A')] });
    expect((await teacher.post(`${sheetUrl('secA')}/submit`)).body).toEqual({ status: 'SUBMITTED' });
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('a2', 'sports', 'B')] })).status).toBe(409);
    expect((await teacher.post(`${sheetUrl('secA')}/review`, { decision: 'APPROVE' })).status).toBe(403);
    expect((await principal.post(`${sheetUrl('secA')}/review`, { decision: 'RETURN' })).status).toBe(400); // needs a note
    expect((await principal.post(`${sheetUrl('secA')}/review`, { decision: 'RETURN', note: 'Recheck Bilal' })).body).toEqual({ status: 'DRAFT' });
    expect((await teacher.get(sheetUrl('secA'))).body.sheet).toMatchObject({ status: 'DRAFT', reviewNote: 'Recheck Bilal' });
    await teacher.put(sheetUrl('secA'), { records: [grade('a2', 'conduct', 'B')] });
    await teacher.post(`${sheetUrl('secA')}/submit`);
    expect((await principal.post(`${sheetUrl('secA')}/review`, { decision: 'APPROVE' })).body).toEqual({ status: 'APPROVED' });
    expect((await teacher.put(sheetUrl('secA'), { records: [grade('a2', 'conduct', 'A')] })).body.message).toMatch(/approved/i);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'CoScholasticSheet' } });
    expect(audit.length).toBeGreaterThanOrEqual(5);
  });

  it('block publication until every started sheet is approved, then lock', async () => {
    // Section B is started by the exam controller but not finished.
    expect((await controller.put(sheetUrl('secB'), { records: [grade('b1', 'conduct', 'B')] })).status).toBe(200);
    const blocked = await principal.post(`/term-results/${ids.term}/publish`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/co-scholastic grades of Grade 5 B/);
    await controller.put(sheetUrl('secB'), { records: [grade('b1', 'sports', 'C')] });
    await controller.post(`${sheetUrl('secB')}/submit`);
    expect((await controller.post(`${sheetUrl('secB')}/review`, { decision: 'APPROVE' })).status).toBe(403); // submitted it (and no marks:approve on review)
    await principal.post(`${sheetUrl('secB')}/review`, { decision: 'APPROVE' });
    expect((await principal.post(`/term-results/${ids.term}/publish`)).status).toBe(200);

    expect((await teacher.get(sheetUrl('secA'))).body).toMatchObject({ canEdit: false, canReopen: false, lockedReason: expect.stringMatching(/published/) });
    expect((await principal.post(`${sheetUrl('secA')}/reopen`, { note: 'Late change' })).status).toBe(409);
    // The database refuses too.
    await expect(t.prisma.coScholasticGrade.updateMany({ where: { studentId: ids.a1 }, data: { grade: 'C' } })).rejects.toThrow();
    await expect(t.prisma.coScholasticSheet.updateMany({ where: { termResultId: ids.term }, data: { status: 'DRAFT' } })).rejects.toThrow();
  });

  it('appear on the report card on their own and never change the percentage', async () => {
    const cards = await teacher.get(`/term-results/${ids.term}/report-cards?sectionId=${ids.secA}`);
    expect(cards.status).toBe(200);
    const ayesha = cards.body.find((c: { student: { id: string } }) => c.student.id === ids.a1);
    expect(ayesha.result).toMatchObject({ percentage: 75, grade: 'B' });
    expect(ayesha.result.coScholastic).toBeUndefined();
    expect(ayesha.coScholastic).toEqual([
      { area: 'Conduct', grade: 'A', descriptor: 'Outstanding', remarks: 'Helpful to classmates' },
      { area: 'Sports', grade: 'B', descriptor: 'Very good', remarks: null },
    ]);
    const results = await principal.get(`/term-results/${ids.term}/results`);
    const zara = results.body.items.find((r: { student: { id: string } }) => r.student.id === ids.b1);
    expect(zara).toMatchObject({ percentage: 50, coScholastic: [{ area: 'Conduct', grade: 'B' }, { area: 'Sports', grade: 'C' }] });
  });

  it('protect areas whose grades are in use', async () => {
    expect((await orgAdmin.put(`/co-scholastic/areas/${ids.conduct}`, { name: 'Conduct', grades: scale.slice(1) })).status).toBe(409); // A was given
    const renamed = await orgAdmin.put(`/co-scholastic/areas/${ids.conduct}`, { name: 'Conduct', grades: [{ grade: 'A', descriptor: 'Exemplary' }, ...scale.slice(1)] });
    expect(renamed.status).toBe(200);
    expect((await orgAdmin.delete(`/co-scholastic/areas/${ids.conduct}`)).status).toBe(409);
    const spare = await orgAdmin.post('/co-scholastic/areas', { name: 'Art', grades: scale });
    expect((await orgAdmin.delete(`/co-scholastic/areas/${spare.body.id}`)).status).toBe(204);
    // The published snapshot keeps the descriptor it was published with.
    const card = await principal.get(`/term-results/${ids.term}/report-cards?studentId=${ids.a1}`);
    expect(card.body[0].coScholastic[0]).toMatchObject({ grade: 'A', descriptor: 'Outstanding' });
  });
});

describe('report card PDFs', () => {
  it('render one student’s term report card with their name and co-scholastic grades', async () => {
    const res = await pdf(classTeacher.post(`/term-results/${ids.term}/report-cards/pdf`, { studentId: ids.a1 }));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="?report-card-Annual-result-CS-a1\.pdf"?/);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(body.length).toBeGreaterThan(1000);
    expect(pageCount(body)).toBe(1);
    const text = pdfTextOf(body);
    expect(text).toContain('Ayesha Khan');
    expect(text).toContain('Conduct');
    expect(text).toContain('Outstanding');
    expect(text).not.toContain(ids.a1); // no raw ids
  });

  it('render a whole section, one page per student, for exams too', async () => {
    const term = await pdf(classTeacher.post(`/term-results/${ids.term}/report-cards/pdf`, { sectionId: ids.secA }));
    expect(term.status).toBe(200);
    expect(pageCount(term.body as Buffer)).toBe(2);
    const exam = await pdf(principal.post(`/report-cards/${ids.exam}/pdf`, { sectionId: ids.secB }));
    expect(exam.status).toBe(200);
    expect(pageCount(exam.body as Buffer)).toBe(1);
    expect(pdfTextOf(exam.body as Buffer)).toContain('Zara Khan');
    const all = await pdf(principal.post(`/report-cards/${ids.exam}/pdf`, { sectionId: ids.secA }));
    expect(pageCount(all.body as Buffer)).toBe(2);
  });

  it('respect permission and scope, and are audited as exports', async () => {
    expect((await teacher.post(`/term-results/${ids.term}/report-cards/pdf`, { studentId: ids.a1 })).status).toBe(403); // can only print
    expect((await classTeacher.post(`/term-results/${ids.term}/report-cards/pdf`, { studentId: ids.b1 })).status).toBe(404);
    expect((await classTeacher.post(`/report-cards/${ids.exam}/pdf`, { sectionId: ids.secB })).status).toBe(404);
    expect((await adminB.post(`/report-cards/${ids.exam}/pdf`, { sectionId: ids.secA })).status).toBe(404);
    expect((await principal.post(`/report-cards/${ids.exam}/pdf`, {})).status).toBe(400);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, action: 'EXPORT', module: 'report_cards' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.summary)).toEqual(
      expect.arrayContaining([expect.stringMatching(/report card of Ayesha Khan \(CS-a1\) as PDF/), expect.stringMatching(/Downloaded 2 .*report cards of Grade 5 .*A as PDF/)]),
    );
  });
});
