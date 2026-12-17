import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // campus admin, campus A: timetable:*
let principal: Client; // principal, campus A: view + approve
let adminB: Client; // campus admin, campus B
let teacher: Client; // teacher T1, campus A
let t1 = '';
const ids = {} as Record<'year' | 'shift' | 'p1' | 'p2' | 'brk' | 'p3' | 'p4' | 'g5' | 'secA' | 'secB' | 'lab' | 'mth' | 'eng' | 'sci' | 'art' | 'tt' | 'tt2', string>;

interface Entry {
  id: string;
  sectionId: string;
  subjectId: string;
  teacherId: string | null;
  roomId: string | null;
  periodId: string;
  weekday: string;
}

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const o = org.organizationId;
  const A = org.campuses.a;
  const p = t.prisma;
  admin = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: A }])).email);
  principal = await loginAs(t.app, (await createUser(p, org, [{ role: 'principal', campusId: A }])).email);
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: org.campuses.b }])).email);
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  t1 = teacherUser.id;
  teacher = await loginAs(t.app, teacherUser.email);
  const t2 = (await createUser(p, org, [{ role: 'teacher', campusId: A }])).id;

  const today = new Date();
  const y = today.getUTCFullYear();
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: new Date(Date.UTC(y - 1, 7, 1)), endDate: new Date(Date.UTC(y + 1, 5, 30)) } })).id;
  ids.shift = (await p.shift.create({ data: { organizationId: o, campusId: A, name: 'Morning', code: 'MOR', startTime: '08:00', endTime: '11:00', workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'] } })).id;
  const period = async (name: string, kind: 'LESSON' | 'BREAK', start: string, end: string, sortOrder: number) =>
    (await p.periodDefinition.create({ data: { organizationId: o, campusId: A, shiftId: ids.shift, name, kind, startTime: start, endTime: end, sortOrder } })).id;
  ids.p1 = await period('Period 1', 'LESSON', '08:00', '08:40', 1);
  ids.p2 = await period('Period 2', 'LESSON', '08:40', '09:20', 2);
  ids.brk = await period('Break', 'BREAK', '09:20', '09:40', 3);
  ids.p3 = await period('Period 3', 'LESSON', '09:40', '10:20', 4);
  ids.p4 = await period('Period 4', 'LESSON', '10:20', '11:00', 5);
  const r1 = (await p.room.create({ data: { organizationId: o, campusId: A, name: 'Room 1', code: 'R1' } })).id;
  const r2 = (await p.room.create({ data: { organizationId: o, campusId: A, name: 'Room 2', code: 'R2' } })).id;
  ids.lab = (await p.room.create({ data: { organizationId: o, campusId: A, name: 'Science Lab', code: 'LAB', isLab: true } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', roomId: r1, shiftId: ids.shift } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', roomId: r2, shiftId: ids.shift } })).id;
  const subject = async (code: string, name: string, requiresLab = false) => (await p.subject.create({ data: { organizationId: o, code, name, requiresLab } })).id;
  ids.mth = await subject('MTH', 'Mathematics');
  ids.eng = await subject('ENG', 'English');
  ids.sci = await subject('SCI', 'Science', true);
  ids.art = await subject('ART', 'Art');
  for (const [subjectId, periodsPerWeek] of [
    [ids.mth, 5],
    [ids.eng, 5],
    [ids.sci, 3],
    [ids.art, 2],
  ] as const) {
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId, periodsPerWeek } });
  }
  for (const sectionId of [ids.secA, ids.secB]) {
    await p.teachingAssignment.createMany({
      data: [
        { organizationId: o, campusId: A, academicYearId: ids.year, sectionId, subjectId: ids.mth, teacherId: t1 },
        { organizationId: o, campusId: A, academicYearId: ids.year, sectionId, subjectId: ids.eng, teacherId: t2 },
      ],
    });
  }
});
afterAll(() => t.close());

const entries = async (timetableId: string) => (await t.prisma.timetableEntry.findMany({ where: { timetableId } })) as Entry[];

describe('timetable generation (CP-SAT)', () => {
  it('checks the inputs first and stays within campus scope', async () => {
    const q = `?campusId=${org.campuses.a}&academicYearId=${ids.year}`;
    expect((await teacher.get(`/timetables/check${q}`)).status).toBe(403);
    expect((await adminB.get(`/timetables/check${q}`)).status).toBe(404);
    const check = await admin.get(`/timetables/check${q}`);
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({ sections: 2, courses: 8, lessons: 30, teachers: 2, lessonSlots: 20, labRooms: 1, canGenerate: true });
    // Science and Art have no teacher yet: a warning, not a blocker.
    expect(check.body.issues).toEqual([expect.objectContaining({ level: 'warning', message: expect.stringMatching(/^4 subjects have no teacher yet/) })]);
  });

  it('refuses impossible inputs before solving', async () => {
    await t.prisma.classSubject.updateMany({ where: { classId: ids.g5, subjectId: ids.art }, data: { periodsPerWeek: 8 } });
    const res = await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Too many' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/needs 21 lessons a week but has only 20 lesson periods/);
    expect(res.body.issues.length).toBe(2);
    await t.prisma.classSubject.updateMany({ where: { classId: ids.g5, subjectId: ids.art }, data: { periodsPerWeek: 2 } });
  });

  it('generates a clash-free timetable that meets every weekly demand', async () => {
    expect((await principal.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Term 1' })).status).toBe(403);
    const res = await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Term 1', timeLimitSeconds: 10 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: expect.stringMatching(/^TT-\d{4}-\d{4}$/), lessonCount: 30, solverStatus: expect.stringMatching(/^(OPTIMAL|FEASIBLE)$/) });
    ids.tt = res.body.id;
    const all = await entries(ids.tt);
    expect(all).toHaveLength(30);
    const count = (f: (e: Entry) => boolean) => all.filter(f).length;
    for (const sec of [ids.secA, ids.secB]) {
      expect(count((e) => e.sectionId === sec && e.subjectId === ids.mth)).toBe(5);
      expect(count((e) => e.sectionId === sec && e.subjectId === ids.sci)).toBe(3);
      expect(count((e) => e.sectionId === sec && e.subjectId === ids.art)).toBe(2);
      // Five maths lessons on five days: once a day.
      expect(new Set(all.filter((e) => e.sectionId === sec && e.subjectId === ids.mth).map((e) => e.weekday)).size).toBe(5);
    }
    const slot = (e: Entry) => `${e.weekday}:${e.periodId}`;
    const teacherSlots = all.filter((e) => e.teacherId === t1).map(slot);
    expect(new Set(teacherSlots).size).toBe(teacherSlots.length);
    // One lab: science lessons are in the lab and never at the same time.
    const sci = all.filter((e) => e.subjectId === ids.sci);
    expect(sci.every((e) => e.roomId === ids.lab)).toBe(true);
    expect(new Set(sci.map(slot)).size).toBe(sci.length);
    expect(all.some((e) => e.periodId === ids.brk)).toBe(false);
    expect(await t.prisma.auditLog.count({ where: { entityId: ids.tt, action: 'GENERATE' } })).toBe(1);
  });

  it('moves lessons in a draft only when nothing clashes', async () => {
    const all = await entries(ids.tt);
    const base = `/timetables/${ids.tt}/entries`;
    const slotKey = (w: string, pid: string) => `${w}:${pid}`;
    const busy = (sec: string) => new Set(all.filter((e) => e.sectionId === sec).map((e) => slotKey(e.weekday, e.periodId)));
    const busyA = busy(ids.secA);
    const busyB = busy(ids.secB);
    const lessonSlots = ['MON', 'TUE', 'WED', 'THU', 'FRI'].flatMap((w) => [ids.p1, ids.p2, ids.p3, ids.p4].map((pid) => ({ w, pid })));
    const common = lessonSlots.find((s) => !busyA.has(slotKey(s.w, s.pid)) && !busyB.has(slotKey(s.w, s.pid)));
    expect(common).toBeDefined();
    const aMath = all.find((e) => e.sectionId === ids.secA && e.subjectId === ids.mth)!;
    const bMath = all.find((e) => e.sectionId === ids.secB && e.subjectId === ids.mth)!;
    const aOther = all.find((e) => e.sectionId === ids.secA && e.id !== aMath.id)!;

    expect((await principal.patch(`${base}/${aMath.id}`, { weekday: common!.w, periodId: common!.pid })).status).toBe(403);
    expect((await admin.patch(`${base}/${aMath.id}`, { weekday: aOther.weekday, periodId: aOther.periodId })).status).toBe(409);
    expect((await admin.patch(`${base}/${aMath.id}`, { weekday: 'MON', periodId: ids.brk })).status).toBe(400);
    expect((await admin.patch(`${base}/${aMath.id}`, { weekday: 'SAT', periodId: ids.p1 })).status).toBe(400);
    const moved = await admin.patch(`${base}/${aMath.id}`, { weekday: common!.w, periodId: common!.pid });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ weekday: common!.w, periodId: common!.pid });
    // The same teacher can't take section B at that moment.
    const clash = await admin.patch(`${base}/${bMath.id}`, { weekday: common!.w, periodId: common!.pid });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toMatch(/already teaches Grade 5 – A/);
    expect(await t.prisma.auditLog.count({ where: { entityId: aMath.id, action: 'UPDATE' } })).toBe(1);
  });

  it('publishes one timetable at a time; published lessons are frozen', async () => {
    const detail = await principal.get(`/timetables/${ids.tt}`);
    expect(detail.body).toMatchObject({ status: 'DRAFT', canEdit: false, canPublish: true, canDelete: false });
    expect(detail.body.entries).toHaveLength(30);
    expect((await admin.get(`/timetables/${ids.tt}`)).body).toMatchObject({ canEdit: true, canDelete: true });
    expect((await adminB.get(`/timetables/${ids.tt}`)).status).toBe(404);
    expect((await teacher.get(`/timetables/${ids.tt}`)).status).toBe(404);

    const pub = await principal.post(`/timetables/${ids.tt}/publish`, {});
    expect(pub.status).toBe(201);
    expect(pub.body).toMatchObject({ status: 'PUBLISHED', publishedBy: expect.any(Object) });
    expect((await principal.post(`/timetables/${ids.tt}/publish`, {})).status).toBe(409);
    expect((await admin.delete(`/timetables/${ids.tt}`)).status).toBe(409);
    const one = (await entries(ids.tt))[0]!;
    expect((await admin.patch(`/timetables/${ids.tt}/entries/${one.id}`, { weekday: one.weekday, periodId: one.periodId })).status).toBe(409);
    await expect(t.prisma.timetableEntry.update({ where: { id: one.id }, data: { roomId: null } })).rejects.toThrow(/published timetable/);
    await expect(t.prisma.timetable.delete({ where: { id: ids.tt } })).rejects.toThrow(/Only draft timetables/);

    // The teacher sees their own lessons from the published timetable.
    const mine = await teacher.get('/timetables/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.kind).toBe('teacher');
    expect(mine.body.entries).toHaveLength(10);
    expect(mine.body.entries[0]).toMatchObject({ subject: { name: 'Mathematics' }, sectionName: expect.stringMatching(/^Grade 5 – [AB]$/) });

    // Publishing a newer timetable archives the old one.
    ids.tt2 = (await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Term 2', timeLimitSeconds: 10 })).body.id;
    expect((await principal.post(`/timetables/${ids.tt2}/publish`, {})).status).toBe(201);
    const list = await admin.get(`/timetables?campusId=${org.campuses.a}`);
    const status = Object.fromEntries(list.body.items.map((i: { id: string; status: string }) => [i.id, i.status]));
    expect(status).toEqual({ [ids.tt]: 'ARCHIVED', [ids.tt2]: 'PUBLISHED' });
    expect((await adminB.get('/timetables')).body.items).toHaveLength(0);
    expect(await t.prisma.auditLog.count({ where: { entityId: { in: [ids.tt, ids.tt2] }, action: 'PUBLISH' } })).toBe(2);
  });

  it('deletes drafts', async () => {
    const draft = (await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Scratch', timeLimitSeconds: 5 })).body.id as string;
    expect((await principal.delete(`/timetables/${draft}`)).status).toBe(403);
    expect((await admin.delete(`/timetables/${draft}`)).status).toBe(204);
    expect(await t.prisma.timetableEntry.count({ where: { timetableId: draft } })).toBe(0);
  });
});
