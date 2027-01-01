import { createHash } from 'node:crypto';
import { monthRange, weekdayOf, workingDates, zonedDateTime } from '@school/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

// Biometric / card-reader punches: device push with a per-device token, and imported device files.
// Nothing here talks to a real device; the requests are what a device (or a bridge in front of it) would send.

let t: TestApp;
let org: OrgFixture;
let hr: Client; // full staff_attendance rights at campus A
let hr2: Client; // approves leave
let hrB: Client; // campus B only
let teacher: Client; // no staff attendance rights
let token = '';
let deviceId = '';

const TZ = 'Asia/Karachi'; // UTC+5, no daylight saving
const MON_FRI = ['MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
const today = zonedDateTime(new Date(), TZ).date;
const prevMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
const W = workingDates(monthRange(prevMonth), MON_FRI, []); // last month: in the past and not in any payroll
let saturday = monthRange(prevMonth).startDate;
while (weekdayOf(saturday) !== 'SAT') saturday = addDays(saturday, 1);
const ids = {} as Record<'e1' | 'e2' | 'e3' | 'cl', string>;
const num = {} as Record<'e1' | 'e2' | 'e3', string>;

const push = (body: object, auth: string | null = `Bearer ${token}`) => {
  const r = request(t.app.getHttpServer()).post('/api/v1/staff-attendance/devices/punches');
  return (auth ? r.set('Authorization', auth) : r).send(body);
};
const record = async (employeeId: string, date: string) =>
  t.prisma.staffAttendance.findFirst({ where: { employeeId, date: new Date(`${date}T00:00:00Z`) }, select: { status: true, checkIn: true, checkOut: true, source: true, deviceId: true, markedById: true } });

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  await t.prisma.organization.update({ where: { id: org.organizationId }, data: { timezone: TZ } });
  const A = org.campuses.a;
  hr = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: A }])).email);
  hr2 = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: A }])).email);
  hrB = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'hr_manager', campusId: org.campuses.b }])).email);
  teacher = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'teacher', campusId: A }])).email);
  for (const [key, firstName] of [['e1', 'Hina'], ['e2', 'Kamran'], ['e3', 'Zara']] as const) {
    const r = await hr.post('/employees', { campusId: A, gender: 'FEMALE', joinDate: `${Number(today.slice(0, 4)) - 2}-01-10`, firstName, lastName: 'Staff' });
    ids[key] = r.body.id;
    num[key] = r.body.employeeNumber;
  }
});
afterAll(() => t.close());

describe('clock settings and devices', () => {
  it('needs the campus start time before devices or imports', async () => {
    expect((await hr.get(`/staff-attendance/clock-settings?campusId=${org.campuses.a}`)).body).toMatchObject({ configured: false, canConfigure: true });
    expect((await hr.post('/staff-attendance/devices', { campusId: org.campuses.a, name: 'Main gate' })).status).toBe(409);
    expect((await hr.post('/staff-attendance/punches/import', { campusId: org.campuses.a, fileName: 'x.csv', rows: [{ employeeNumber: num.e1, timestamp: `${W[0]} 08:00` }] })).status).toBe(409);
    const body = { campusId: org.campuses.a, startTime: '08:00', graceMinutes: 10 };
    expect((await teacher.put('/staff-attendance/clock-settings', body)).status).toBe(403);
    expect((await hrB.put('/staff-attendance/clock-settings', body)).status).toBe(404);
    expect((await hr.put('/staff-attendance/clock-settings', { ...body, graceMinutes: 500 })).status).toBe(400);
    expect((await hr.put('/staff-attendance/clock-settings', body)).body).toMatchObject({ configured: true, startTime: '08:00', graceMinutes: 10 });
  });

  it('shows a device token once and stores only its digest', async () => {
    expect((await teacher.post('/staff-attendance/devices', { campusId: org.campuses.a, name: 'Main gate' })).status).toBe(403);
    expect((await hrB.post('/staff-attendance/devices', { campusId: org.campuses.a, name: 'Main gate' })).status).toBe(404);
    const r = await hr.post('/staff-attendance/devices', { campusId: org.campuses.a, name: 'Main gate', location: 'Front entrance' });
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^dvc_/);
    token = r.body.token;
    deviceId = r.body.device.id;
    const stored = await t.prisma.attendanceDevice.findUniqueOrThrow({ where: { id: deviceId } });
    expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    const list = await hr.get('/staff-attendance/devices');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ name: 'Main gate', isActive: true, canRevoke: true, punches: 0 });
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(JSON.stringify(list.body)).not.toContain(stored.tokenHash);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, module: 'staff_attendance' } });
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(JSON.stringify(audit)).not.toContain(stored.tokenHash);
    expect((await hrB.get('/staff-attendance/devices')).body.items).toHaveLength(0);
  });
});

describe('device push', () => {
  it('refuses missing or wrong tokens and bad bodies', async () => {
    const body = { punches: [{ employeeNumber: num.e1, timestamp: `${W[0]} 07:55:00` }] };
    expect((await push(body, null)).status).toBe(401);
    expect((await push(body, 'Bearer dvc_not-a-real-token')).status).toBe(401);
    expect((await push(body, token)).status).toBe(401); // no "Bearer"
    expect((await push({ punches: [] })).status).toBe(400);
    expect((await push({ punches: [{ employeeNumber: num.e1, timestamp: 'yesterday' }] })).status).toBe(400);
    expect(await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } })).toBe(0);
  });

  it('turns the first punch into the check-in: present up to start + grace, late after', async () => {
    const r = await push({
      punches: [
        { employeeNumber: num.e1, timestamp: `${W[0]} 13:30:00` },
        { employeeNumber: num.e1, timestamp: `${W[0]} 08:10:40` },
        { employeeNumber: num.e2.toLowerCase(), timestamp: `${W[0]} 08:11:00` },
        { employeeNumber: 'NOBODY-1', timestamp: `${W[0]} 08:00:00` },
        { employeeNumber: num.e3, timestamp: `${addDays(today, 2)} 08:00:00` },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ received: 5, stored: 3, duplicates: 0, days: { created: 2, updated: 0, kept: 0 } });
    expect(r.body.rejected.map((x: { index: number }) => x.index)).toEqual([3, 4]);
    expect(await record(ids.e1, W[0]!)).toMatchObject({ status: 'PRESENT', checkIn: '08:10', checkOut: '13:30', source: 'DEVICE', deviceId, markedById: null });
    expect(await record(ids.e2, W[0]!)).toMatchObject({ status: 'LATE', checkIn: '08:11', checkOut: null, source: 'DEVICE' });
    // Local times are the organization's (UTC+5).
    const p = await t.prisma.attendancePunch.findFirstOrThrow({ where: { employeeId: ids.e1, localTime: '08:10:40' } });
    expect(p.punchedAt.toISOString()).toBe(`${W[0]}T03:10:40.000Z`);
    // The register shows where the mark came from.
    const reg = await hr.get(`/staff-attendance/register?campusId=${org.campuses.a}&date=${W[0]}`);
    expect(JSON.stringify(reg.body)).toContain('Main gate');
    const device = (await hr.get('/staff-attendance/devices')).body.items[0];
    expect(device.punches).toBe(3);
    expect(device.lastSeenAt).not.toBeNull();
  });

  it('skips punches it already has, and moves the check-in when an earlier punch arrives', async () => {
    const again = await push({ punches: [{ employeeNumber: num.e1, timestamp: `${W[0]} 08:10:40` }, { employeeNumber: num.e1, timestamp: `${W[0]} 08:10:40` }] });
    expect(again.body).toMatchObject({ stored: 0, duplicates: 2, days: { created: 0, updated: 0 } });
    // An explicit offset is honoured: 02:40Z is 07:40 in Karachi.
    const earlier = await push({ punches: [{ employeeNumber: num.e2, timestamp: `${W[0]}T02:40:00Z` }] });
    expect(earlier.body).toMatchObject({ stored: 1, days: { updated: 1 } });
    expect(await record(ids.e2, W[0]!)).toMatchObject({ status: 'PRESENT', checkIn: '07:40', checkOut: '08:11' });
    expect(await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } })).toBe(4);
  });

  it('never overwrites a mark made by hand, and hand marks replace punch marks', async () => {
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[1], records: [{ employeeId: ids.e3, status: 'ABSENT' }] })).status).toBe(200);
    const r = await push({ punches: [{ employeeNumber: num.e3, timestamp: `${W[1]} 07:50:00` }] });
    expect(r.body).toMatchObject({ stored: 1, days: { kept: 1, created: 0 } });
    expect(await record(ids.e3, W[1]!)).toMatchObject({ status: 'ABSENT', source: 'MANUAL' });
    // A manual correction of a punch mark becomes a hand mark, which later punches leave alone.
    expect((await hr.put('/staff-attendance', { campusId: org.campuses.a, date: W[0], records: [{ employeeId: ids.e2, status: 'HALF_DAY' }] })).status).toBe(200);
    expect(await record(ids.e2, W[0]!)).toMatchObject({ status: 'HALF_DAY', source: 'MANUAL', deviceId: null });
    expect((await push({ punches: [{ employeeNumber: num.e2, timestamp: `${W[0]} 07:30:00` }] })).body.days).toMatchObject({ kept: 1 });
    expect(await record(ids.e2, W[0]!)).toMatchObject({ status: 'HALF_DAY', source: 'MANUAL' });
  });

  it('leaves days of approved leave and days off alone', async () => {
    ids.cl = (await hr.post('/leave-types', { name: 'Casual leave', code: 'CL', daysPerYear: 10 })).body.id;
    const leave = async (date: string, isHalfDay: boolean) => {
      const r = await hr.post('/leave-requests', { employeeId: ids.e1, leaveTypeId: ids.cl, startDate: date, endDate: date, isHalfDay, reason: 'Family matter' });
      expect(r.status).toBe(201);
      expect((await hr2.post(`/leave-requests/${r.body.id}/decision`, { decision: 'APPROVED' })).body.status).toBe('APPROVED');
    };
    await leave(W[2]!, false);
    await leave(W[3]!, true);
    const r = await push({
      punches: [
        { employeeNumber: num.e1, timestamp: `${W[2]} 08:00:00` },
        { employeeNumber: num.e1, timestamp: `${W[3]} 12:30:00` },
        { employeeNumber: num.e1, timestamp: `${saturday} 09:00:00` },
      ],
    });
    expect(r.body).toMatchObject({ stored: 3, days: { onLeave: 1, created: 1, notWorkingDay: 1 } });
    expect(await record(ids.e1, W[2]!)).toBeNull();
    expect(await record(ids.e1, W[3]!)).toMatchObject({ status: 'HALF_DAY', checkIn: '12:30', source: 'DEVICE' });
    expect(await record(ids.e1, saturday)).toBeNull();
  });

  it('keeps punches append-only in the database', async () => {
    const p = await t.prisma.attendancePunch.findFirstOrThrow({ where: { organizationId: org.organizationId } });
    await expect(t.prisma.attendancePunch.update({ where: { id: p.id }, data: { localTime: '00:00:00' } })).rejects.toThrow();
    await expect(t.prisma.attendancePunch.delete({ where: { id: p.id } })).rejects.toThrow();
    await expect(t.prisma.attendanceDevice.delete({ where: { id: deviceId } })).rejects.toThrow();
  });
});

describe('punch file import', () => {
  const A = () => org.campuses.a;

  it('checks every row first and saves nothing when one is wrong', async () => {
    const before = await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } });
    const rows = [
      { employeeNumber: num.e3, timestamp: `${W[4]} 08:05` },
      { employeeNumber: 'NOBODY-2', timestamp: `${W[4]} 08:05` },
      { employeeNumber: num.e3, timestamp: '31/12/2026 08:00' },
      { employeeNumber: '', timestamp: `${W[4]} 08:05` },
    ];
    expect((await teacher.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows })).status).toBe(403);
    expect((await hrB.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows })).status).toBe(404);
    const dry = await hr.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dryRun: true, totalRows: 4, validRows: 1, failedRows: 3, imported: 0 });
    expect(dry.body.errors.map((e: { row: number }) => e.row)).toEqual([2, 3, 4]);
    const failed = await hr.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows, dryRun: false });
    expect(failed.body).toMatchObject({ dryRun: false, imported: 0, failedRows: 3 });
    expect(await t.prisma.importJob.findUniqueOrThrow({ where: { id: failed.body.jobId } })).toMatchObject({ type: 'staff_punches', status: 'FAILED', importedRows: 0 });
    expect(await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } })).toBe(before);
    const tooMany = Array.from({ length: 5001 }, () => rows[0]!);
    expect((await hr.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'big.csv', rows: tooMany })).status).toBe(400);
  });

  it('imports a clean file, skipping punches already stored', async () => {
    const rows = [
      { employeeNumber: num.e3, timestamp: `${W[4]} 08:05` },
      { employeeNumber: num.e3, timestamp: `${W[4]} 14:00:00` },
      { employeeNumber: num.e1, timestamp: `${W[0]} 08:10:40` }, // already pushed by the device
    ];
    const dry = await hr.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows });
    expect(dry.body).toMatchObject({ dryRun: true, validRows: 3, failedRows: 0, newPunches: 2, duplicates: 1 });
    expect(await record(ids.e3, W[4]!)).toBeNull();
    const done = await hr.post('/staff-attendance/punches/import', { campusId: A(), fileName: 'punches.csv', rows, dryRun: false });
    expect(done.body).toMatchObject({ dryRun: false, imported: 2, duplicates: 1, days: { created: 1, updated: 0 } });
    expect(await record(ids.e3, W[4]!)).toMatchObject({ status: 'PRESENT', checkIn: '08:05', checkOut: '14:00', source: 'DEVICE', deviceId: null });
    expect(await t.prisma.importJob.findUniqueOrThrow({ where: { id: done.body.jobId } })).toMatchObject({ status: 'COMPLETED', importedRows: 2 });
    const listed = await hr.get(`/staff-attendance/punches?employeeId=${ids.e3}&date=${W[4]}`);
    expect(listed.body.items.map((p: { localTime: string; source: string; localDate: string }) => [p.localDate, p.localTime, p.source])).toEqual([
      [W[4], '14:00:00', 'IMPORT'],
      [W[4], '08:05:00', 'IMPORT'],
    ]);
  });
});

describe('revoking and rate limits', () => {
  it('a revoked token stops working at once', async () => {
    expect((await hrB.post(`/staff-attendance/devices/${deviceId}/revoke`)).status).toBe(404);
    expect((await teacher.post(`/staff-attendance/devices/${deviceId}/revoke`)).status).toBe(403);
    expect((await hr.post(`/staff-attendance/devices/${deviceId}/revoke`)).body).toMatchObject({ isActive: false, canRevoke: false });
    expect((await hr.post(`/staff-attendance/devices/${deviceId}/revoke`)).status).toBe(409);
    expect((await push({ punches: [{ employeeNumber: num.e1, timestamp: `${W[5]} 08:00` }] })).status).toBe(401);
    await expect(t.prisma.attendanceDevice.update({ where: { id: deviceId }, data: { revokedAt: null } })).rejects.toThrow();
  });

  it('limits each device to DEVICE_RATE_LIMIT_PER_MINUTE pushes a minute', async () => {
    token = (await hr.post('/staff-attendance/devices', { campusId: org.campuses.a, name: 'Staff room' })).body.token;
    const statuses: number[] = [];
    // Empty bodies are refused after the token and rate checks, so these are cheap.
    for (let i = 0; i < 61; i++) statuses.push((await push({})).status);
    expect(statuses.slice(0, 60).every((s) => s === 400)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});
