import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let controller: Client; // sets up exams and enters marks; can't publish
let principal: Client; // approves marks, publishes and withdraws
let teacher: Client; // teaches in section A only
let adminB: Client; // another campus

const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'scale' | 'g5' | 'secA' | 'secB' | 'math' | 'eng' | 'sci' | 'a1' | 'a2' | 'a3' | 'b1' | 'mid' | 'final' | 'term', string>;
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
  for (const [key, name, code] of [['math', 'Mathematics', 'MATH'], ['eng', 'English', 'ENG'], ['sci', 'Science', 'SCI']] as const) {
    ids[key] = (await p.subject.create({ data: { organizationId: o, name, code } })).id;
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId: ids[key], periodsPerWeek: 5 } });
  }
  // a3 joined after the mid-term.
  for (const [key, section, roll, joined] of [['a1', 'secA', 2, -150], ['a2', 'secA', 1, -150], ['a3', 'secA', 3, -30], ['b1', 'secB', 1, -150]] as const) {
    ids[key] = (await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `R-${key}`, firstName: key.toUpperCase(), lastName: 'Test', gender: 'FEMALE', dateOfBirth: d(-4000), admissionDate: d(joined) } })).id;
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: ids[key], academicYearId: ids.year, classId: ids.g5, sectionId: ids[section], rollNumber: roll, startDate: d(joined) } });
  }
  controller = await loginAs(t.app, (await createUser(p, org, [{ role: 'examination_controller', campusId: A }])).email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.math, teacherId: teacherUser.id } });
  teacher = await loginAs(t.app, teacherUser.email);
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: org.campuses.b }])).email);

  // Mid-term: Mathematics /50, English /100. Final: three papers /100.
  ids.mid = await runExam('Mid-term', -60, [
    ['math', 50, 20, { secA: { a1: 40, a2: null }, secB: { b1: 10 } }],
    ['eng', 100, 33, { secA: { a1: 80, a2: 60 }, secB: { b1: 50 } }],
  ]);
  ids.final = await runExam('Final', -10, [
    ['math', 100, 40, { secA: { a1: 90, a2: 60, a3: 100 }, secB: { b1: 30 } }],
    ['eng', 100, 33, { secA: { a1: 70, a2: 60, a3: 100 }, secB: { b1: 90 } }],
    ['sci', 100, 40, { secA: { a1: 50, a2: 60, a3: 100 }, secB: { b1: 90 } }],
  ]);
});
afterAll(() => t.close());

/** Create an exam and take it to "all marks approved" through the API. null = absent. */
async function runExam(name: string, start: number, papers: [Key, number, number, Partial<Record<Key, Partial<Record<Key, number | null>>>>][]) {
  const exam = (await controller.post('/exams', { campusId: org.campuses.a, academicYearId: ids.year, gradingScaleId: ids.scale, name, type: 'OTHER', startDate: addDays(today, start), endDate: addDays(today, start + 2) })).body.id as string;
  const created: [string, (typeof papers)[number][3]][] = [];
  for (const [subject, maxMarks, passMarks, marks] of papers) created.push([(await controller.post(`/exams/${exam}/papers`, { classId: ids.g5, subjectId: ids[subject], maxMarks, passMarks })).body.id, marks]);
  await controller.post(`/exams/${exam}/status`, { status: 'SCHEDULED' });
  for (const [paper, marks] of created) {
    for (const [section, records] of Object.entries(marks)) {
      const url = `/marks/sheets/${paper}/${ids[section as Key]}`;
      await controller.put(url, { records: Object.entries(records).map(([s, m]) => ({ studentId: ids[s as Key], marksObtained: m, isAbsent: m === null })) });
      await controller.post(`${url}/submit`);
      expect((await principal.post(`${url}/review`, { decision: 'APPROVE' })).status).toBe(200);
    }
  }
  return exam;
}

const input = (mid = 30, final = 70) => ({ name: 'Annual result', gradingScaleId: ids.scale, exams: [{ examId: ids.final, weight: final }, { examId: ids.mid, weight: mid }] });
const create = (client: Client, over: object = {}) => client.post('/term-results', { campusId: org.campuses.a, academicYearId: ids.year, ...input(), ...over });

describe('term results', () => {
  it('needs weights of exactly 100%, distinct exams and exams of the same campus and year', async () => {
    expect((await create(controller, input(30, 60))).status).toBe(400);
    expect((await create(controller, { exams: [{ examId: ids.mid, weight: 50 }, { examId: ids.mid, weight: 50 }] })).status).toBe(400);
    expect((await create(controller, { exams: [{ examId: ids.mid, weight: 50 }, { examId: ids.year, weight: 50 }] })).status).toBe(400);
    expect((await create(teacher)).status).toBe(403);
    expect((await create(adminB)).status).toBe(404);
    const res = await create(controller, input(50, 50));
    expect(res.status).toBe(201);
    ids.term = res.body.id;
    expect(res.body.exams.map((e: { exam: { name: string } }) => e.exam.name)).toEqual(['Mid-term', 'Final']); // by date
    expect((await create(controller)).status).toBe(409); // same name
    expect((await controller.put(`/term-results/${ids.term}`, input())).body.exams.map((e: { weight: number }) => e.weight)).toEqual([30, 70]);
  });

  it('waits until every exam is published', async () => {
    await principal.post(`/results/exams/${ids.mid}/publish`);
    expect((await principal.get(`/term-results/${ids.term}/results`)).body).toMatchObject({ waitingFor: ['Final'], items: [] });
    const early = await principal.post(`/term-results/${ids.term}/publish`);
    expect(early.status).toBe(409);
    expect(early.body.message).toMatch(/Final/);
    expect((await principal.get(`/term-results/${ids.term}`)).body.status).toBe('DRAFT'); // rolled back
    await principal.post(`/results/exams/${ids.final}/publish`);
  });

  it('previews weighted results; ranks only students with every exam', async () => {
    const res = await principal.get(`/term-results/${ids.term}/results`);
    const by = Object.fromEntries(res.body.items.map((r: { student: { id: string }; percentage: number; grade: string; isPass: boolean; isComplete: boolean; sectionRank: number | null; classRank: number | null }) => [r.student.id, [r.percentage, r.grade, r.isPass, r.isComplete, r.sectionRank, r.classRank]]));
    expect(by[ids.a1]).toEqual([73, 'B', true, true, 1, 1]); // 30% of 80 + 70% of 70
    expect(by[ids.a2]).toEqual([54, 'C', true, true, 2, 3]); // absent once, but Mathematics still reaches 42%
    expect(by[ids.b1]).toEqual([61, 'B', false, true, 1, 2]); // Mathematics 27% is below its 40% pass mark
    expect(by[ids.a3]).toEqual([100, 'A', true, false, null, null]); // joined later
    expect((await teacher.get(`/term-results/${ids.term}/results`)).body.items).toHaveLength(3);
    expect((await adminB.get(`/term-results/${ids.term}`)).status).toBe(404);
  });

  it('publishes a fixed snapshot and protects the exams behind it', async () => {
    expect((await controller.post(`/term-results/${ids.term}/publish`)).status).toBe(403);
    const both = await Promise.all([1, 2].map(() => principal.post(`/term-results/${ids.term}/publish`)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 200)!.body).toMatchObject({ students: 4, passed: 3, incomplete: 1 });
    expect((await controller.put(`/term-results/${ids.term}`, input(50, 50))).status).toBe(409);
    const blocked = await principal.post(`/results/exams/${ids.mid}/withdraw`, { reason: 'Recheck requested' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/Annual result/);
    expect((await principal.get(`/results/exams/${ids.mid}`)).body.published).toBe(true);
    await expect(t.prisma.termResultRow.updateMany({ where: { studentId: ids.a1 }, data: { percentage: 99 } })).rejects.toThrow(/immutable/);
    await expect(t.prisma.termResultExam.updateMany({ where: { termResultId: ids.term }, data: { weight: 50 } })).rejects.toThrow(/cannot change/);
  });

  it('serves report cards for a student or a whole section, within the viewer’s scope', async () => {
    const section = await teacher.get(`/term-results/${ids.term}/report-cards?sectionId=${ids.secA}`);
    expect(section.body.map((c: { student: { id: string } }) => c.student.id)).toEqual([ids.a2, ids.a1, ids.a3]); // roll-number order
    expect(section.body[1].result).toMatchObject({ percentage: 73, remark: 'Good', sectionRank: 1, sectionSize: 2, classRank: 1, classSize: 3 });
    expect((await teacher.get(`/term-results/${ids.term}/report-cards?sectionId=${ids.secB}`)).status).toBe(404);
    expect((await teacher.get(`/term-results/${ids.term}/report-cards?studentId=${ids.b1}`)).status).toBe(404);
    expect((await principal.get(`/term-results/${ids.term}/report-cards`)).status).toBe(400);
    expect((await principal.get(`/term-results/students/${ids.a1}`)).body).toMatchObject([{ percentage: 73, termResult: { name: 'Annual result' } }]);

    // The same for a single exam.
    const exam = await teacher.get(`/report-cards/${ids.mid}?sectionId=${ids.secA}`);
    expect(exam.body.map((c: { student: { id: string } }) => c.student.id)).toEqual([ids.a2, ids.a1]);
    expect(exam.body[1]).toEqual((await principal.get(`/report-cards/${ids.mid}/students/${ids.a1}`)).body);
    expect((await teacher.get(`/report-cards/${ids.mid}?sectionId=${ids.secB}`)).status).toBe(404);
  });

  it('is withdrawn with a reason, after which exams can be corrected; history is kept', async () => {
    expect((await principal.post(`/term-results/${ids.term}/withdraw`, {})).status).toBe(400);
    expect((await principal.post(`/term-results/${ids.term}/withdraw`, { reason: 'Recheck requested' })).body).toEqual({ status: 'DRAFT' });
    expect((await principal.get(`/term-results/${ids.term}/report-cards?studentId=${ids.a1}`)).status).toBe(404);
    expect((await principal.post(`/results/exams/${ids.mid}/withdraw`, { reason: 'Recheck requested' })).status).toBe(200);
    expect((await controller.delete(`/term-results/${ids.term}`)).status).toBe(409); // was published before
    expect((await principal.get(`/term-results/${ids.term}`)).body.publications).toMatchObject([{ withdrawReason: 'Recheck requested', _count: { rows: 4 } }]);
    const draft = await create(controller, { name: 'Unused' });
    expect((await controller.delete(`/term-results/${draft.body.id}`)).status).toBe(204);
  });
});
