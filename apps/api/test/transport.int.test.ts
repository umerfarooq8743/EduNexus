import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toDateOnly, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let manager: Client;
let other: Client; // transport manager of the other campus
let finance: Client;
let teacher: Client;
const today = todayIso();
const month = today.slice(0, 7);
const first = `${month}-01`;
const ids = {} as Record<'vehicle' | 'route' | 'route2' | 'stop1' | 'stop2' | 'far' | 'head' | 'tuition', string>;
const students: string[] = [];

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  const as = async (role: string, campusId: string) => loginAs(t.app, (await createUser(p, org, [{ role, campusId }])).email);
  manager = await as('transport_manager', A);
  other = await as('transport_manager', org.campuses.b);
  finance = await as('finance_manager', A);
  teacher = await as('teacher', A);
  const year = await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: toDateOnly(addDays(today, -200)), endDate: toDateOnly(addDays(today, 165)) } });
  const cls = await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } });
  const section = await p.section.create({ data: { organizationId: o, campusId: A, classId: cls.id, name: 'A', code: 'A', capacity: 30 } });
  for (let n = 1; n <= 4; n++) {
    const s = await p.student.create({ data: { organizationId: o, campusId: A, admissionNumber: `T-${n}`, firstName: `Rider${n}`, lastName: 'Test', gender: 'MALE', dateOfBirth: toDateOnly('2014-01-01'), admissionDate: toDateOnly(addDays(today, -150)) } });
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: s.id, academicYearId: year.id, classId: cls.id, sectionId: section.id, startDate: toDateOnly(addDays(today, -150)) } });
    students.push(s.id);
  }
  const guardian = await p.guardian.create({ data: { organizationId: o, firstName: '=Parent', lastName: 'One', phone: '0300-1234567' } });
  await p.studentGuardian.create({ data: { studentId: students[0]!, guardianId: guardian.id, relationship: 'FATHER', isPrimary: true } });
  ids.head = (await finance.post('/fee-heads', { name: 'Transport', code: 'BUS' })).body.id;
  ids.tuition = (await finance.post('/fee-heads', { name: 'Tuition', code: 'TUI' })).body.id;
  // The class pays a flat 1,000 for transport; students with a seat pay their own fare instead.
  const structure = await finance.post('/fee-structures', { campusId: A, academicYearId: year.id, classId: cls.id, name: 'Grade 5', dueDay: 28, lateFee: 0, items: [{ feeHeadId: ids.tuition, amount: 5000, frequency: 'MONTHLY' }, { feeHeadId: ids.head, amount: 1000, frequency: 'MONTHLY' }] });
  expect(structure.status).toBe(201);
});
afterAll(() => t.close());

const seat = (studentId: string, stopId: string, startDate = first, more: object = {}) => manager.post('/transport/allocations', { studentId, stopId, startDate, ...more });

describe('transport', () => {
  it('sets up a vehicle and a route with stops', async () => {
    const vehicle = { campusId: org.campuses.a, registrationNumber: 'lea 1234', capacity: 2, driverName: 'Aslam', driverPhone: '0300-7654321', insuranceExpiry: addDays(today, 10) };
    expect((await teacher.post('/transport/vehicles', vehicle)).status).toBe(403);
    expect((await other.post('/transport/vehicles', vehicle)).status).toBe(404);
    const v = await manager.post('/transport/vehicles', vehicle);
    expect(v.body).toMatchObject({ registrationNumber: 'LEA 1234', insuranceExpiry: addDays(today, 10) });
    ids.vehicle = v.body.id;
    expect((await manager.post('/transport/vehicles', vehicle)).status).toBe(409);
    const route = { campusId: org.campuses.a, name: 'North', vehicleId: ids.vehicle, stops: [{ name: 'Mall Road', pickupTime: '07:10', dropTime: '14:20', fare: 2500 }, { name: 'Canal View', fare: 3000 }] };
    expect((await manager.post('/transport/routes', { ...route, stops: [route.stops[0], { ...route.stops[1], name: 'mall road' }] })).status).toBe(400);
    const r = await manager.post('/transport/routes', route);
    expect(r.body.stops.map((s: { name: string }) => s.name)).toEqual(['Mall Road', 'Canal View']);
    ids.route = r.body.id;
    [ids.stop1, ids.stop2] = r.body.stops.map((s: { id: string }) => s.id) as [string, string];
    const r2 = await manager.post('/transport/routes', { campusId: org.campuses.a, name: 'South', stops: [{ name: 'Airport', fare: 4000 }] });
    ids.route2 = r2.body.id;
    ids.far = r2.body.stops[0].id;
    expect((await other.get('/transport/routes')).body.items).toHaveLength(0);
  });

  it('never seats more students than the vehicle holds', async () => {
    const race = await Promise.all([seat(students[0]!, ids.stop1), seat(students[1]!, ids.stop1), seat(students[2]!, ids.stop2)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    expect((await manager.get('/transport/routes?search=north')).body.items[0]).toMatchObject({ seatsTaken: 2 });
    const v = { registrationNumber: 'LEA 1234', capacity: 1, driverName: 'Aslam', driverPhone: '0300-7654321', isActive: true };
    expect((await manager.put(`/transport/vehicles/${ids.vehicle}`, v)).status).toBe(409);
    expect((await manager.put(`/transport/vehicles/${ids.vehicle}`, { ...v, capacity: 3 })).status).toBe(200);
    for (const [i, r] of race.entries()) if (r.status === 409) expect((await seat(students[i]!, i === 2 ? ids.stop2 : ids.stop1)).status).toBe(201);
  });

  it('moves a student to another stop without overlapping seats', async () => {
    expect((await seat(students[2]!, ids.stop1)).status).toBe(409); // same start date
    const moved = await seat(students[2]!, ids.far, addDays(today, 40), { fare: 3500, direction: 'PICKUP' });
    expect(moved.body).toMatchObject({ fare: 3500, direction: 'PICKUP' });
    const mine = (await manager.get(`/transport/allocations?studentId=${students[2]}`)).body.items;
    expect(mine.map((a: { endDate: string | null }) => a.endDate)).toEqual([null, addDays(today, 39)]);
    // The future seat was never used, so ending it before it starts removes it.
    expect((await manager.post(`/transport/allocations/${moved.body.id}/end`, { endDate: today })).status).toBe(204);
    expect((await manager.get(`/transport/allocations?studentId=${students[2]}`)).body.items).toHaveLength(1);
    await expect(
      t.prisma.transportAllocation.create({ data: { organizationId: org.organizationId, campusId: org.campuses.a, studentId: students[2]!, stopId: ids.far, fare: 1, startDate: toDateOnly(today), createdById: (await t.prisma.user.findFirstOrThrow()).id } }),
    ).rejects.toThrow(/no_overlap/);
  });

  it('keeps stops and routes that students have used', async () => {
    const body = { name: 'North', vehicleId: ids.vehicle, isActive: true, stops: [{ id: ids.stop1, name: 'Mall Road', pickupTime: '07:15', fare: 2600 }] };
    expect((await manager.put(`/transport/routes/${ids.route}`, body)).status).toBe(409); // Canal View is in use
    expect((await manager.put(`/transport/routes/${ids.route}`, { ...body, stops: [{ id: ids.far, name: 'X', fare: 1 }] })).status).toBe(400);
    const ok = await manager.put(`/transport/routes/${ids.route}`, { ...body, stops: [{ id: ids.stop2, name: 'Canal View', fare: 3000 }, ...body.stops, { name: 'New stop', fare: 100 }] });
    expect(ok.body.stops.map((s: { name: string }) => s.name)).toEqual(['Canal View', 'Mall Road', 'New stop']);
    expect((await manager.delete(`/transport/routes/${ids.route}`)).status).toBe(409);
    expect((await manager.delete(`/transport/vehicles/${ids.vehicle}`)).status).toBe(409);
    expect((await manager.delete(`/transport/routes/${ids.route2}`)).status).toBe(204);
  });

  it('puts the fare on the monthly fee voucher once a fee head is chosen', async () => {
    const generate = (dryRun: boolean) => finance.post('/fee-vouchers/generate', { campusId: org.campuses.a, period: month, issueDate: first, dueDate: addDays(today, 30), dryRun });
    expect((await generate(true)).body.totals.gross).toBe(4 * 6000);
    expect((await manager.put('/transport/settings', { feeHeadId: ids.head })).body.feeHeadId).toBe(ids.head);
    // Riders 1 and 2 pay 2,500 (their agreed fare, not the stop's new one), rider 3 pays 3,000, rider 4 the class amount.
    const done = await generate(false);
    expect(done.body.totals.gross).toBe(4 * 5000 + 2500 + 2500 + 3000 + 1000);
    const v = await t.prisma.feeVoucher.findFirstOrThrow({ where: { studentId: students[2]! }, include: { lines: { orderBy: { position: 'asc' } } } });
    expect(v.lines.map((l) => l.description)).toEqual(['Tuition', 'Transport: Canal View']);
  });

  it('exports the driver’s list', async () => {
    const res = await manager.post(`/transport/routes/${ids.route}/export`);
    expect(res.headers['content-disposition']).toContain('route-north.csv');
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines.find((l) => l.includes('Rider1'))).toContain("'=Parent One,0300-1234567");
    expect((await teacher.post(`/transport/routes/${ids.route}/export`)).status).toBe(403);
  });
});
