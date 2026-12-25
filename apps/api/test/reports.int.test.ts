import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { ReportSchedulesService } from '../src/modules/reports/report-schedules.service.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let adminA: Client; // campus admin A: reports:*, every dataset
let adminB: Client; // campus admin B
let accountant: Client; // campus A: students + fees only
let teacher: Client; // no reports permission
let adminUser: { id: string; email: string };
const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const ids = {} as Record<'year' | 'secA' | 'secB' | 'secC' | 'sara' | 'shared' | 'private', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const o = org.organizationId;
  const A = org.campuses.a;
  const B = org.campuses.b;
  const p = t.prisma;
  adminUser = await createUser(p, org, [{ role: 'campus_administrator', campusId: A }]);
  adminA = await loginAs(t.app, adminUser.email);
  adminB = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: B }])).email);
  accountant = await loginAs(t.app, (await createUser(p, org, [{ role: 'accountant', campusId: A }])).email);
  teacher = await loginAs(t.app, (await createUser(p, org, [{ role: 'teacher', campusId: A }])).email);

  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  const g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: g5, name: 'A', code: 'A' } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: g5, name: 'B', code: 'B' } })).id;
  const g5b = (await p.schoolClass.create({ data: { organizationId: o, campusId: B, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secC = (await p.section.create({ data: { organizationId: o, campusId: B, classId: g5b, name: 'A', code: 'A' } })).id;

  let n = 0;
  const enroll = async (campusId: string, classId: string, sectionId: string, firstName: string, gender: 'MALE' | 'FEMALE') => {
    n++;
    const s = await p.student.create({ data: { organizationId: o, campusId, admissionNumber: `R-${n}`, firstName, lastName: 'Test', gender, dateOfBirth: d(-4000), admissionDate: d(-100) } });
    const e = await p.enrollment.create({ data: { organizationId: o, campusId, studentId: s.id, academicYearId: ids.year, classId, sectionId, rollNumber: n, startDate: d(-100) } });
    return { id: s.id, enrollmentId: e.id };
  };
  const sara = await enroll(A, g5, ids.secA, 'Sara', 'FEMALE');
  ids.sara = sara.id;
  const hamza = await enroll(A, g5, ids.secB, 'Hamza', 'MALE');
  await enroll(A, g5, ids.secA, '=SUM(A1)', 'MALE');
  await enroll(B, g5b, ids.secC, 'Zoya', 'FEMALE');

  for (const [offset, status] of [[-5, 'PRESENT'], [-4, 'PRESENT'], [-3, 'ABSENT'], [-2, 'PRESENT']] as const) {
    await p.studentAttendance.create({ data: { organizationId: o, campusId: A, sectionId: ids.secA, studentId: sara.id, enrollmentId: sara.enrollmentId, date: d(offset), status, markedById: adminUser.id } });
  }
  await p.studentAttendance.create({ data: { organizationId: o, campusId: A, sectionId: ids.secB, studentId: hamza.id, enrollmentId: hamza.enrollmentId, date: d(-40), status: 'PRESENT', markedById: adminUser.id } });

  await p.feeVoucher.create({
    data: {
      organizationId: o, campusId: A, academicYearId: ids.year, studentId: sara.id, sectionId: ids.secA, classId: g5, number: 'FV-R-1', period: today.slice(0, 7),
      issueDate: d(-10), dueDate: d(-1), grossAmount: 5000, concessionAmount: 0, netAmount: 5000, fineAmount: 200, paidAmount: 2000, status: 'PARTIALLY_PAID', createdById: adminUser.id,
    },
  });
  for (const [campusId, num, first] of [[A, 'E-1', 'Asma'], [B, 'E-2', 'Bilal']] as const) {
    await p.employee.create({ data: { organizationId: o, campusId, employeeNumber: num, firstName: first, lastName: 'Staff', gender: 'FEMALE', employmentType: 'PERMANENT', status: 'ACTIVE', joinDate: d(-300) } });
  }
});
afterAll(() => t.close());

const run = (c: Client, body: object) => c.post('/reports/run', body);

describe('report datasets', () => {
  it('offers only the datasets the viewer may see', async () => {
    const a = await adminA.get('/reports/datasets');
    expect(a.status).toBe(200);
    expect(a.body.map((x: { key: string }) => x.key)).toEqual(['students', 'attendance', 'fee_vouchers', 'employees', 'exam_results']);
    expect((await accountant.get('/reports/datasets')).body.map((x: { key: string }) => x.key)).toEqual(['students', 'fee_vouchers']);
    expect((await teacher.get('/reports/datasets')).status).toBe(403);
  });

  it('runs a students report within the campus scope, with labels instead of codes', async () => {
    const res = await run(adminA, { dataset: 'students', columns: ['admissionNumber', 'name', 'section', 'gender'], sortBy: 'name', sortOrder: 'desc' });
    expect(res.status).toBe(200);
    expect(res.body.columns.map((c: { label: string }) => c.label)).toEqual(['Admission no.', 'Name', 'Section', 'Gender']);
    expect(res.body.rows.map((r: { name: string }) => r.name)).toEqual(['Sara Test', 'Hamza Test', '=SUM(A1) Test']);
    expect(res.body.rows[0]).toEqual({ admissionNumber: 'R-1', name: 'Sara Test', section: 'Grade 5 – A', gender: 'Female' });
    expect(res.body.total).toBe(3);

    const filtered = await run(adminA, { dataset: 'students', columns: ['name'], filters: { sectionId: ids.secB, gender: 'MALE' } });
    expect(filtered.body.rows).toEqual([{ name: 'Hamza Test' }]);
    const b = await run(adminB, { dataset: 'students', columns: ['name', 'campus'] });
    expect(b.body.rows).toEqual([{ name: 'Zoya Test', campus: 'Campus B' }]);
  });

  it('rejects unknown columns, filters and values', async () => {
    expect((await run(adminA, { dataset: 'students', columns: ['passwordHash'] })).status).toBe(400);
    expect((await run(adminA, { dataset: 'students', columns: ['name'], filters: { userId: 'x' } })).status).toBe(400);
    expect((await run(adminA, { dataset: 'students', columns: ['name'], filters: { status: 'ALUMNI' } })).status).toBe(400);
    expect((await run(adminA, { dataset: 'students', columns: [] })).status).toBe(400);
    expect((await run(adminA, { dataset: 'payroll', columns: ['name'] })).status).toBe(400);
    expect((await run(adminA, { dataset: 'attendance', columns: ['name'] })).status).toBe(400); // dates required
  });

  it('summarises attendance, fees and staff', async () => {
    const att = await run(adminA, { dataset: 'attendance', columns: ['name', 'present', 'absent', 'marked', 'rate'], filters: { from: addDays(today, -7), to: today, sectionId: ids.secA } });
    expect(att.status).toBe(200);
    expect(att.body.rows.find((r: { name: string }) => r.name === 'Sara Test')).toEqual({ name: 'Sara Test', present: 3, absent: 1, marked: 4, rate: 75 });
    expect((await run(adminA, { dataset: 'attendance', columns: ['name'], filters: { from: today, to: addDays(today, -7) } })).status).toBe(400);

    const fees = await run(adminA, { dataset: 'fee_vouchers', columns: ['number', 'student', 'netAmount', 'fines', 'paid', 'balance', 'status'] });
    expect(fees.body.rows).toEqual([{ number: 'FV-R-1', student: 'Sara Test', netAmount: 5000, fines: 200, paid: 2000, balance: 3200, status: 'Partly paid' }]);

    const staff = await run(adminA, { dataset: 'employees', columns: ['employeeNumber', 'name', 'employmentType'] });
    expect(staff.body.rows).toEqual([{ employeeNumber: 'E-1', name: 'Asma Staff', employmentType: 'Permanent' }]);
    expect((await run(accountant, { dataset: 'employees', columns: ['name'] })).status).toBe(403);
  });

  it('exports CSV safely and records the export', async () => {
    const res = await adminA.post('/reports/export', { dataset: 'students', columns: ['admissionNumber', 'name', 'section'], sortBy: 'admissionNumber' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="students-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Admission no.,Name,Section');
    expect(lines[3]).toBe("R-3,'=SUM(A1) Test,Grade 5 – A");
    const excel = await adminA.post('/reports/export', { dataset: 'students', columns: ['name'], format: 'XLSX' }).buffer(true).parse((r, done) => {
      const parts: Buffer[] = [];
      r.on('data', (c: Buffer) => parts.push(c)).on('end', () => done(null, Buffer.concat(parts)));
    });
    expect(excel.status).toBe(200);
    expect(excel.headers['content-disposition']).toMatch(/\.xlsx"/);
    expect((excel.body as Buffer).subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    expect((await teacher.post('/reports/export', { dataset: 'students', columns: ['name'] })).status).toBe(403);
    const audit = await t.prisma.auditLog.findFirst({ where: { organizationId: org.organizationId, action: 'EXPORT', module: 'reports' }, orderBy: { createdAt: 'asc' } });
    expect(audit?.summary).toMatch(/Exported the Students report as CSV \(3 rows\)/);
  });
});

describe('saved reports', () => {
  it('saves reports and shares them without widening anyone’s access', async () => {
    const body = { name: 'Section list', dataset: 'students', columns: ['name', 'section'], filters: {}, isShared: true };
    const created = await adminA.post('/reports', body);
    expect(created.status).toBe(201);
    ids.shared = created.body.id;
    expect((await adminA.post('/reports', body)).status).toBe(400); // same name
    ids.private = (await adminA.post('/reports', { ...body, name: 'My staff list', dataset: 'employees', columns: ['name'], isShared: false })).body.id;
    await adminA.post('/reports', { ...body, name: 'Shared staff list', dataset: 'employees', columns: ['name'] });

    const mine = await adminA.get('/reports');
    expect(mine.body.items.map((r: { name: string }) => r.name)).toEqual(['My staff list', 'Section list', 'Shared staff list']);
    // The accountant can't see employees, so neither employee report is listed.
    expect((await accountant.get('/reports')).body.items.map((r: { name: string }) => r.name)).toEqual(['Section list']);
    expect((await adminB.get(`/reports/${ids.private}`)).status).toBe(404);

    // Running the shared report as campus B shows campus B’s students only.
    const saved = (await adminB.get(`/reports/${ids.shared}`)).body;
    expect(saved).toMatchObject({ isMine: false, datasetLabel: 'Students', columns: ['name', 'section'] });
    const rows = await run(adminB, { dataset: saved.dataset, columns: saved.columns, filters: saved.filters });
    expect(rows.body.rows).toEqual([{ name: 'Zoya Test', section: 'Grade 5 – A' }]);
  });

  it('lets only the owner change or delete a saved report', async () => {
    expect((await adminB.patch(`/reports/${ids.shared}`, { name: 'Mine now' })).status).toBe(403);
    expect((await accountant.patch(`/reports/${ids.shared}`, { name: 'x' })).status).toBe(403); // no reports:edit
    expect((await adminA.patch(`/reports/${ids.shared}`, { columns: ['salary'] })).status).toBe(400);
    expect((await adminA.patch(`/reports/${ids.shared}`, { columns: ['name', 'gender'], sortBy: 'name' })).status).toBe(200);
    expect((await adminB.delete(`/reports/${ids.shared}`)).status).toBe(403);
    expect((await adminA.delete(`/reports/${ids.shared}`)).status).toBe(204);
    expect((await adminA.get(`/reports/${ids.shared}`)).status).toBe(404);
  });
});

describe('scheduled reports', () => {
  it('emails the owner of the schedule what they may see, once per run', async () => {
    const schedules = t.app.get(ReportSchedulesService);
    const p = t.prisma;
    const report = (await adminA.post('/reports', { name: 'Weekly students', dataset: 'students', columns: ['name'], filters: {}, isShared: true })).body;
    const path = `/reports/${report.id}/schedule`;
    expect((await adminA.put(path, { frequency: 'WEEKLY', onDay: 9 })).status).toBe(400);
    expect((await teacher.put(path, { frequency: 'DAILY' })).status).toBe(403);
    expect((await adminA.put(path, { frequency: 'WEEKLY', onDay: 1, format: 'CSV' })).status).toBe(200);
    expect((await adminB.put(path, { frequency: 'DAILY', format: 'CSV' })).status).toBe(200);
    expect((await adminA.get('/reports/schedules')).body.items).toMatchObject([{ reportId: report.id, frequency: 'WEEKLY', onDay: 1 }]);
    expect(await schedules.sendDue()).toBe(0);

    const due = () => p.reportSchedule.updateMany({ where: { reportId: report.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    await due();
    t.mail.outbox.length = 0;
    // Two servers at the same moment.
    const sent = await Promise.all([schedules.sendDue(), schedules.sendDue()]);
    expect(sent[0] + sent[1]).toBe(2);
    expect(t.mail.outbox).toHaveLength(2);
    const text = (to: string) => t.mail.outbox.find((m) => m.to === to)!.attachments![0]!.content.toString();
    expect(text(adminUser.email)).toContain('Sara Test');
    expect(text(adminUser.email)).not.toContain('Zoya');
    const other = t.mail.outbox.find((m) => m.to !== adminUser.email)!;
    expect(other.attachments![0]!.content.toString()).toContain('Zoya Test');
    expect(other.attachments![0]!.content.toString()).not.toContain('Sara');

    // Without the permission nothing is sent, and the schedule says why.
    await p.userRole.deleteMany({ where: { userId: adminUser.id } });
    await due();
    t.mail.outbox.length = 0;
    expect(await schedules.sendDue()).toBe(1);
    expect(t.mail.outbox.some((m) => m.to === adminUser.email)).toBe(false);
    expect(await p.reportSchedule.findFirst({ where: { userId: adminUser.id } })).toMatchObject({ lastError: expect.stringContaining('permission') as string, attempts: 0 });
    // A mail failure is tried again soon.
    await due();
    const send = t.mail.send.bind(t.mail);
    t.mail.send = () => Promise.reject(new Error('smtp down'));
    expect(await schedules.sendDue()).toBe(0);
    t.mail.send = send;
    const retry = await p.reportSchedule.findFirstOrThrow({ where: { reportId: report.id, userId: { not: adminUser.id } } });
    expect(retry).toMatchObject({ attempts: 1, lastError: 'The email could not be sent.' });
    expect(retry.nextRunAt.getTime() - Date.now()).toBeLessThan(11 * 60_000);
    expect((await adminB.delete(path)).status).toBe(204);
    expect((await adminB.delete(path)).status).toBe(404);
  });
});
