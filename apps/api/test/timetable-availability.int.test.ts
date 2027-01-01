import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../src/config/env.js';
import { TimetableSolver } from '../src/modules/timetable/timetable-solver.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // campus admin, campus A: timetable:* (configure included)
let principal: Client; // timetable view + approve, no configure
let adminB: Client;
let t1 = '';
let t2 = '';
const ids = {} as Record<'year' | 'shift' | 'p1' | 'p2' | 'brk' | 'p3' | 'p4' | 'g5' | 'secA' | 'secB' | 'mth' | 'eng' | 'art' | 'engCs', string>;
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;

// Skip the solving tests cleanly when Python with OR-Tools isn't installed (the setup tests still run).
const { python } = new TimetableSolver({ TIMETABLE_SOLVER_PYTHON: process.env['TIMETABLE_SOLVER_PYTHON'], TIMETABLE_SOLVER_SCRIPT: process.env['TIMETABLE_SOLVER_SCRIPT'] } as Env).paths();
const solverReady = spawnSync(python, ['-c', 'import ortools'], { windowsHide: true }).status === 0;
if (!solverReady) console.warn(`Timetable solver not available (${python} can't import ortools): skipping the CP-SAT availability tests.`);

interface Entry {
  id: string;
  sectionId: string;
  subjectId: string;
  teacherId: string | null;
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
  t1 = (await createUser(p, org, [{ role: 'teacher', campusId: A }])).id;
  t2 = (await createUser(p, org, [{ role: 'teacher', campusId: A }])).id;
  await p.user.update({ where: { id: t1 }, data: { firstName: 'Ayesha', lastName: 'Khan' } });

  const y = new Date().getUTCFullYear();
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: new Date(Date.UTC(y - 1, 7, 1)), endDate: new Date(Date.UTC(y + 1, 5, 30)) } })).id;
  ids.shift = (await p.shift.create({ data: { organizationId: o, campusId: A, name: 'Morning', code: 'MOR', startTime: '08:00', endTime: '11:00', workingDays: [...DAYS] } })).id;
  const period = async (name: string, kind: 'LESSON' | 'BREAK', start: string, end: string, sortOrder: number) =>
    (await p.periodDefinition.create({ data: { organizationId: o, campusId: A, shiftId: ids.shift, name, kind, startTime: start, endTime: end, sortOrder } })).id;
  ids.p1 = await period('Period 1', 'LESSON', '08:00', '08:40', 1);
  ids.p2 = await period('Period 2', 'LESSON', '08:40', '09:20', 2);
  ids.brk = await period('Break', 'BREAK', '09:20', '09:40', 3);
  ids.p3 = await period('Period 3', 'LESSON', '09:40', '10:20', 4);
  ids.p4 = await period('Period 4', 'LESSON', '10:20', '11:00', 5);
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', shiftId: ids.shift } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', shiftId: ids.shift } })).id;
  const subject = async (code: string, name: string) => (await p.subject.create({ data: { organizationId: o, code, name } })).id;
  ids.mth = await subject('MTH', 'Mathematics');
  ids.eng = await subject('ENG', 'English');
  ids.art = await subject('ART', 'Art');
  for (const [subjectId, periodsPerWeek] of [
    [ids.mth, 5],
    [ids.eng, 5],
    [ids.art, 2],
  ] as const) {
    const cs = await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId, periodsPerWeek } });
    if (subjectId === ids.eng) ids.engCs = cs.id;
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

const q = () => `?campusId=${org.campuses.a}&academicYearId=${ids.year}`;
const lessonPeriods = () => [ids.p1, ids.p2, ids.p3, ids.p4];
/** T1 leaves early on Monday and never teaches the first period on other days. */
const t1Rules = () => ({
  campusId: org.campuses.a,
  maxPeriodsPerDay: 3,
  maxPeriodsPerWeek: null,
  note: 'Part-time: mornings at another school',
  slots: [
    ...[ids.p3, ids.p4].map((periodId) => ({ periodId, weekday: 'MON', preference: 'UNAVAILABLE' })),
    ...DAYS.slice(1).map((weekday) => ({ periodId: ids.p1, weekday, preference: 'UNAVAILABLE' })),
    { periodId: ids.p4, weekday: 'FRI', preference: 'AVOID' },
  ],
});

describe('teacher availability setup', () => {
  it('needs timetable:configure at the campus', async () => {
    expect((await principal.get(`/timetables/setup/availability${q()}`)).status).toBe(403);
    expect((await adminB.get(`/timetables/setup/availability${q()}`)).status).toBe(404);
    expect((await principal.put(`/timetables/setup/availability/${t1}`, t1Rules())).status).toBe(403);
    const res = await admin.get(`/timetables/setup/availability${q()}`);
    expect(res.status).toBe(200);
    expect(res.body.shifts[0].periods.map((x: { kind: string }) => x.kind)).toEqual(['LESSON', 'LESSON', 'BREAK', 'LESSON', 'LESSON']);
    expect(res.body.teachers).toEqual(
      expect.arrayContaining([
        { teacher: { id: t1, name: 'Ayesha Khan' }, lessons: 10, rule: null },
        { teacher: { id: t2, name: 'Test User' }, lessons: 10, rule: null },
      ]),
    );
  });

  it('checks the marks and limits', async () => {
    const put = (body: object) => admin.put(`/timetables/setup/availability/${t1}`, { ...t1Rules(), ...body });
    expect((await put({ slots: [{ periodId: ids.brk, weekday: 'MON', preference: 'UNAVAILABLE' }] })).status).toBe(400);
    expect((await put({ slots: [{ periodId: ids.p1, weekday: 'SAT', preference: 'UNAVAILABLE' }] })).status).toBe(400);
    expect((await put({ maxPeriodsPerDay: 6, maxPeriodsPerWeek: 4 })).status).toBe(400);
    const twice = [{ periodId: ids.p1, weekday: 'MON', preference: 'UNAVAILABLE' }, { periodId: ids.p1, weekday: 'MON', preference: 'AVOID' }];
    expect((await put({ slots: twice })).status).toBe(400);
    expect((await admin.put(`/timetables/setup/availability/00000000-0000-4000-8000-000000000000`, t1Rules())).status).toBe(404);
  });

  it('saves, replaces and clears a teacher’s rules, with an audit entry each time', async () => {
    const saved = await admin.put(`/timetables/setup/availability/${t1}`, t1Rules());
    expect(saved.status).toBe(200);
    expect(saved.body.rule).toMatchObject({ maxPeriodsPerDay: 3, maxPeriodsPerWeek: null, note: 'Part-time: mornings at another school' });
    expect(saved.body.rule.slots).toHaveLength(7);
    // Saving again replaces the marks rather than adding to them.
    expect((await admin.put(`/timetables/setup/availability/${t1}`, t1Rules())).body.rule.slots).toHaveLength(7);
    const t2Rules = { campusId: org.campuses.a, maxPeriodsPerDay: null, maxPeriodsPerWeek: null, note: null, slots: [{ periodId: ids.p4, weekday: 'MON', preference: 'PREFERRED' }] };
    expect((await admin.put(`/timetables/setup/availability/${t2}`, t2Rules)).status).toBe(200);
    expect((await admin.put(`/timetables/setup/availability/${t2}`, { ...t2Rules, slots: [] })).body.rule).toBeNull();
    expect(await t.prisma.teacherAvailability.count({ where: { teacherId: t2 } })).toBe(0);
    const audits = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'TeacherAvailability' }, orderBy: { id: 'asc' }, select: { action: true, summary: true } });
    expect(audits.map((a) => a.action).sort()).toEqual(['DELETE', 'UPDATE', 'UPDATE', 'UPDATE']);
    expect(audits.find((a) => a.action === 'UPDATE')!.summary).toBe('Set the timetable availability of Ayesha Khan: 6 unavailable, 1 avoided and 0 preferred periods; at most 3 a day');
  });

  it('sets double periods within the weekly periods', async () => {
    expect((await principal.patch(`/timetables/setup/double-periods/${ids.engCs}`, { doublePeriods: 1 })).status).toBe(403);
    const list = await admin.get(`/timetables/setup/double-periods?campusId=${org.campuses.a}`);
    expect(list.body.items).toHaveLength(3);
    const tooMany = await admin.patch(`/timetables/setup/double-periods/${ids.engCs}`, { doublePeriods: 3 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.message).toMatch(/at most 2 can be double periods/);
    const ok = await admin.patch(`/timetables/setup/double-periods/${ids.engCs}`, { doublePeriods: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ id: ids.engCs, doublePeriods: 1 });
  });

  it('reports the rules in the pre-solve check, and refuses limits that can’t be met', async () => {
    const check = await admin.get(`/timetables/check${q()}`);
    expect(check.body).toMatchObject({ teachersWithRules: 1, doublePeriods: 2, canGenerate: true });
    await t.prisma.teacherAvailability.updateMany({ where: { teacherId: t1 }, data: { maxPeriodsPerWeek: 8 } });
    const limited = await admin.get(`/timetables/check${q()}`);
    expect(limited.body.canGenerate).toBe(false);
    expect(limited.body.issues).toContainEqual({ level: 'error', message: 'Ayesha Khan would teach 10 lessons a week, more than their limit of 8.' });
    await t.prisma.teacherAvailability.updateMany({ where: { teacherId: t1 }, data: { maxPeriodsPerWeek: null } });
  });
});

describe.skipIf(!solverReady)('timetable generation with availability (CP-SAT)', () => {
  let entries: Entry[] = [];
  let ttId = '';

  it('never schedules a teacher when they are unavailable, and places double periods back to back', async () => {
    const res = await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'With availability', timeLimitSeconds: 15 });
    expect(res.status).toBe(201);
    ttId = res.body.id;
    entries = await t.prisma.timetableEntry.findMany({ where: { timetableId: ttId } });
    expect(entries).toHaveLength(24);
    const mine = entries.filter((e) => e.teacherId === t1);
    expect(mine).toHaveLength(10);
    expect(mine.some((e) => e.weekday === 'MON' && (e.periodId === ids.p3 || e.periodId === ids.p4))).toBe(false);
    expect(mine.some((e) => e.weekday !== 'MON' && e.periodId === ids.p1)).toBe(false);
    for (const day of DAYS) expect(mine.filter((e) => e.weekday === day).length).toBeLessThanOrEqual(3);
    // English: one double per section — two lessons on one day in Period 1+2 or Period 3+4 (never across the break).
    for (const sec of [ids.secA, ids.secB]) {
      const eng = entries.filter((e) => e.sectionId === sec && e.subjectId === ids.eng);
      expect(eng).toHaveLength(5);
      const byDay = DAYS.map((d) => eng.filter((e) => e.weekday === d).map((e) => e.periodId).sort());
      const doubles = byDay.filter((ps) => ps.length === 2);
      expect(doubles).toHaveLength(1);
      expect([[ids.p1, ids.p2].sort(), [ids.p3, ids.p4].sort()]).toContainEqual(doubles[0]);
    }
  });

  it('refuses to move a lesson into a time the teacher is unavailable', async () => {
    const lesson = entries.find((e) => e.teacherId === t1)!;
    const busy = new Set(entries.filter((e) => e.sectionId === lesson.sectionId).map((e) => `${e.weekday}:${e.periodId}`));
    const off = [{ weekday: 'MON', periodId: ids.p3 }, { weekday: 'MON', periodId: ids.p4 }, ...DAYS.slice(1).map((weekday) => ({ weekday, periodId: ids.p1 }))];
    const target = off.find((x) => !busy.has(`${x.weekday}:${x.periodId}`))!;
    const res = await admin.patch(`/timetables/${ttId}/entries/${lesson.id}`, target);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/^Ayesha Khan is unavailable on \w+day Period [134]\.$/);
  });

  it('names the teacher whose availability makes a timetable impossible', async () => {
    // Away Monday and Tuesday: 12 periods are left, enough for 10 lessons, but Mathematics needs one lesson a day
    // on five days in each section. Only the solver can see that.
    const rules = {
      ...t1Rules(),
      maxPeriodsPerDay: null,
      slots: ['MON', 'TUE'].flatMap((weekday) => lessonPeriods().map((periodId) => ({ periodId, weekday, preference: 'UNAVAILABLE' }))),
    };
    expect((await admin.put(`/timetables/setup/availability/${t1}`, rules)).status).toBe(200);
    expect((await admin.get(`/timetables/check${q()}`)).body.canGenerate).toBe(true);
    const res = await admin.post('/timetables', { campusId: org.campuses.a, academicYearId: ids.year, name: 'Impossible', timeLimitSeconds: 15 });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/because of the availability of Ayesha Khan \(unavailable periods or period limits\)/);
    expect(res.body.message).not.toMatch(/double periods of/);
  }, 90_000);
});
