import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toDateOnly, todayIso } from '../src/common/dates.js';
import { VehicleLocationsService } from '../src/modules/transport/vehicle-locations.service.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let librarian: Client;
let pupil: Client; // student account linked to s1
let pupil2: Client; // linked to s2
let unlinked: Client; // student role, no record
let store: Client; // inventory manager
let manager: Client; // transport manager, campus A
let otherManager: Client; // transport manager, campus B
let teacher: Client;
const today = todayIso();
const ids = {} as Record<'s1' | 's2' | 'book' | 'vehicle' | 'vehicleB' | 'tracker' | 'asset', string>;
let copies: string[] = [];
let token = '';

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const A = org.campuses.a;
  const user = (role: string, campusId: string) => createUser(t.prisma, org, [{ role, campusId }]);
  const as = async (role: string, campusId: string) => loginAs(t.app, (await user(role, campusId)).email);
  librarian = await as('librarian', A);
  store = await as('inventory_manager', A);
  manager = await as('transport_manager', A);
  otherManager = await as('transport_manager', org.campuses.b);
  teacher = await as('teacher', A);
  const student = async (n: string) =>
    (await t.prisma.student.create({ data: { organizationId: org.organizationId, campusId: A, admissionNumber: `OPS-${n}`, firstName: 'Student', lastName: n, gender: 'FEMALE', dateOfBirth: toDateOnly('2013-01-01'), admissionDate: toDateOnly('2026-01-01') } })).id;
  ids.s1 = await student('One');
  ids.s2 = await student('Two');
  const u1 = await user('student', A);
  const u2 = await user('student', A);
  const u3 = await user('student', A);
  await t.prisma.student.update({ where: { id: ids.s1 }, data: { userId: u1.id } });
  await t.prisma.student.update({ where: { id: ids.s2 }, data: { userId: u2.id } });
  pupil = await loginAs(t.app, u1.email);
  pupil2 = await loginAs(t.app, u2.email);
  unlinked = await loginAs(t.app, u3.email);
});
afterAll(() => t.close());

describe('library: scanning, labels and students’ own loans', () => {
  it('issues and finds a loan by a scanned copy number', async () => {
    await librarian.put('/library/settings', { studentDays: 7, staffDays: 30, studentLimit: 3, staffLimit: 5, maxRenewals: 1, finePerDay: 10 });
    const b = await librarian.post('/library/books', { campusId: org.campuses.a, title: 'Chemistry', author: 'B. Ali', copies: 3 });
    ids.book = b.body.id;
    copies = (await librarian.get(`/library/books/${ids.book}`)).body.copies.map((c: { accessionNumber: string }) => c.accessionNumber);
    // Scanners type the number, possibly in lower case.
    expect((await librarian.post('/library/loans', { accessionNumber: copies[0]!.toLowerCase(), studentId: ids.s1 })).status).toBe(201);
    const l2 = await librarian.post('/library/loans', { accessionNumber: copies[1], studentId: ids.s1 });
    await librarian.post(`/library/loans/${l2.body.id}/return`, {});
    await librarian.post('/library/loans', { accessionNumber: copies[2], studentId: ids.s2 });
    const found = await librarian.get(`/library/loans?view=OPEN&accessionNumber=${copies[0]!.toLowerCase()}`);
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0].copy.accessionNumber).toBe(copies[0]);
    // Exact match only: a prefix finds nothing.
    expect((await librarian.get(`/library/loans?view=OPEN&accessionNumber=${copies[0]!.slice(0, -1)}`)).body.items).toHaveLength(0);
  });

  it('lists copies for barcode labels, within the campus', async () => {
    const all = await librarian.get(`/library/labels?bookIds=${ids.book}`);
    expect(all.body).toMatchObject({ total: 3 });
    expect(all.body.items.map((c: { accessionNumber: string }) => c.accessionNumber)).toEqual(copies);
    expect(all.body.items[0].book).toMatchObject({ title: 'Chemistry', author: 'B. Ali' });
    const copyId = (await librarian.get(`/library/books/${ids.book}`)).body.copies[1].id;
    expect((await librarian.get(`/library/labels?copyIds=${copyId}`)).body.items).toHaveLength(1);
    expect((await librarian.get('/library/labels')).status).toBe(400);
    expect((await librarian.get('/library/labels?copyIds=not-an-id')).status).toBe(400);
    expect((await teacher.get(`/library/labels?bookIds=${ids.book}`)).status).toBe(403);
  });

  it('shows a student only their own loans, history and unpaid fines', async () => {
    const loan = (await librarian.get(`/library/loans?view=OPEN&accessionNumber=${copies[0]}`)).body.items[0];
    // Make the open loan overdue, and give the returned one an unpaid fine.
    await t.prisma.libraryLoan.update({ where: { id: loan.id }, data: { issuedOn: toDateOnly(addDays(today, -20)), dueDate: toDateOnly(addDays(today, -2)) } });
    await t.prisma.libraryLoan.updateMany({ where: { studentId: ids.s1, returnedOn: { not: null } }, data: { fineAmount: 30, fineStatus: 'DUE', fineNote: 'Staff-only note' } });
    const mine = await pupil.get('/library/my-loans');
    expect(mine.status).toBe(200);
    expect(mine.body.student).toMatchObject({ id: ids.s1, admissionNumber: 'OPS-One' });
    expect(mine.body.open).toHaveLength(1);
    expect(mine.body.open[0]).toMatchObject({ isOverdue: true, fineToday: 20, dueDate: addDays(today, -2), copy: { accessionNumber: copies[0], book: { title: 'Chemistry' } } });
    expect(mine.body.history).toHaveLength(1);
    expect(mine.body.finesDue).toBe(30);
    expect(JSON.stringify(mine.body)).not.toMatch(/Staff-only note|employee|paymentReference/);
    const theirs = await pupil2.get('/library/my-loans');
    expect(theirs.body.open.map((l: { copy: { accessionNumber: string } }) => l.copy.accessionNumber)).toEqual([copies[2]]);
    expect(theirs.body.finesDue).toBe(0);
    expect((await unlinked.get('/library/my-loans')).body).toMatchObject({ student: null, open: [], history: [] });
    expect((await librarian.get('/library/my-loans')).body.student).toBeNull();
    // The staff screens show a student nothing, and changes are refused.
    expect((await pupil.get('/library/loans')).body.items).toHaveLength(0);
    expect((await pupil.get(`/library/books/${ids.book}`)).status).toBe(404);
    expect((await pupil.get(`/library/labels?bookIds=${ids.book}`)).body.items).toHaveLength(0);
    expect((await pupil.post(`/library/loans/${loan.id}/renew`)).status).toBe(403);
    expect((await pupil.post('/library/loans', { accessionNumber: copies[1], studentId: ids.s1 })).status).toBe(403);
  });
});

describe('inventory: depreciation, labels and tag lookup', () => {
  it('checks depreciation inputs', async () => {
    const base = { campusId: org.campuses.a, name: 'Laptop' };
    expect((await store.post('/inventory/assets', { ...base, usefulLifeMonths: 36 })).status).toBe(400);
    expect((await store.post('/inventory/assets', { ...base, cost: 1000, purchasedOn: '2026-01-01', salvageValue: 2000 })).status).toBe(400);
    expect((await store.post('/inventory/assets', { ...base, disposedOn: '2026-02-01' })).status).toBe(400);
  });

  it('shows straight-line depreciation on the list and the asset', async () => {
    const start = addDays(today, -400);
    const a = await store.post('/inventory/assets', { campusId: org.campuses.a, name: 'Laptop', tag: 'lap-01', cost: 120000, salvageValue: 12000, usefulLifeMonths: 36, purchasedOn: start });
    expect(a.status).toBe(201);
    ids.asset = a.body.id;
    const list = await store.get('/inventory/assets?tag=LAP-01');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].depreciation).toMatchObject({ monthly: 3000 });
    const months = list.body.items[0].depreciation.months;
    expect(months).toBeGreaterThanOrEqual(12);
    expect(list.body.items[0].depreciation.bookValue).toBe(120000 - months * 3000);
    const detail = await store.get(`/inventory/assets/${ids.asset}`);
    expect(detail.body.schedule.at(-1)).toMatchObject({ closing: 12000 });
    expect(detail.body.schedule.reduce((s: number, r: { depreciation: number }) => s + r.depreciation, 0)).toBe(108000);
    // Assets without a useful life show none.
    const plain = await store.post('/inventory/assets', { campusId: org.campuses.a, name: 'Chair', cost: 500 });
    expect((await store.get(`/inventory/assets/${plain.body.id}`)).body).toMatchObject({ depreciation: null, schedule: [] });
    expect((await store.get('/inventory/assets?tag=LAP-0')).body.items).toHaveLength(0);
  });

  it('stops at disposal and reports a period, with a CSV export', async () => {
    const dispose = await store.put(`/inventory/assets/${ids.asset}`, { name: 'Laptop', cost: 120000, salvageValue: 12000, usefulLifeMonths: 36, purchasedOn: addDays(today, -400), status: 'DISPOSED', disposedOn: addDays(today, 1) });
    expect(dispose.status).toBe(400); // not in the future
    expect((await store.put(`/inventory/assets/${ids.asset}`, { name: 'Laptop', cost: 120000, salvageValue: 12000, usefulLifeMonths: 36, purchasedOn: addDays(today, -400), status: 'DISPOSED' })).body).toMatchObject({ disposedOn: today });
    const year = today.slice(0, 4);
    const r = await store.get(`/inventory/assets/depreciation?from=${year}-01-01&to=${year}-12-31`);
    expect(r.status).toBe(200);
    expect(r.body.rows).toHaveLength(1);
    expect(r.body.withoutLife).toBe(1); // the chair
    const row = r.body.rows[0];
    expect(row.closingAccumulated - row.openingAccumulated).toBe(row.charge);
    expect(row.bookValue).toBe(120000 - row.closingAccumulated);
    expect((await store.get(`/inventory/assets/depreciation?from=${year}-12-31&to=${year}-01-01`)).status).toBe(400);
    const csv = await store.post('/inventory/assets/depreciation/export', { from: `${year}-01-01`, to: `${year}-12-31` });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('LAP-01');
    expect(csv.text).toContain('Disposed of');
    expect(await t.prisma.auditLog.count({ where: { organizationId: org.organizationId, module: 'inventory', action: 'EXPORT' } })).toBe(1);
    expect((await teacher.get(`/inventory/assets/depreciation?from=${year}-01-01&to=${year}-12-31`)).status).toBe(403);
  });

  it('lists assets for labels', async () => {
    const r = await store.get(`/inventory/assets/labels?ids=${ids.asset}`);
    expect(r.body.items).toEqual([expect.objectContaining({ tag: 'LAP-01', name: 'Laptop' })]);
  });
});

describe('transport: tracking devices and positions', () => {
  const push = (body: unknown, auth = `Bearer ${token}`) => request(t.app.getHttpServer()).post('/api/v1/transport/locations').set('authorization', auth).send(body as object);
  const point = (over: object = {}) => ({ latitude: 31.5204, longitude: 74.3587, speedKmh: 32.5, recordedAt: new Date().toISOString(), ...over });

  it('registers a device and shows its token once', async () => {
    const v = await manager.post('/transport/vehicles', { campusId: org.campuses.a, registrationNumber: 'TRK 1', capacity: 20, driverName: 'Aslam', driverPhone: '0300-1234567' });
    ids.vehicle = v.body.id;
    ids.vehicleB = (await otherManager.post('/transport/vehicles', { campusId: org.campuses.b, registrationNumber: 'TRK 2', capacity: 20, driverName: 'Bilal', driverPhone: '0300-7654321' })).body.id;
    expect((await teacher.post(`/transport/vehicles/${ids.vehicle}/trackers`, { name: 'GPS box' })).status).toBe(403);
    expect((await otherManager.post(`/transport/vehicles/${ids.vehicle}/trackers`, { name: 'GPS box' })).status).toBe(404);
    const d = await manager.post(`/transport/vehicles/${ids.vehicle}/trackers`, { name: 'GPS box' });
    expect(d.status).toBe(201);
    expect(d.body.token).toMatch(/^vt_[A-Za-z0-9_-]{43}$/);
    token = d.body.token;
    ids.tracker = d.body.id;
    const stored = await t.prisma.vehicleTracker.findUniqueOrThrow({ where: { id: ids.tracker } });
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.tokenHash).not.toContain(token);
    const listed = await manager.get(`/transport/vehicles/${ids.vehicle}/trackers`);
    expect(listed.body.items).toHaveLength(1);
    expect(JSON.stringify(listed.body)).not.toMatch(/token/i);
    const audit = await t.prisma.auditLog.findMany({ where: { organizationId: org.organizationId, entityType: 'VehicleTracker' } });
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it('accepts positions only with a valid token and valid values', async () => {
    expect((await push(point(), '')).status).toBe(401);
    expect((await push(point(), 'Bearer vt_wrong')).status).toBe(401);
    expect((await push({ nonsense: true }, 'Bearer vt_wrong')).status).toBe(401); // the body is not even checked
    expect((await push(point({ latitude: 91 }))).status).toBe(400);
    expect((await push(point({ longitude: -181 }))).status).toBe(400);
    expect((await push(point({ speedKmh: -1 }))).status).toBe(400);
    expect((await push(point({ recordedAt: '2026-12-27 08:00' }))).status).toBe(400);
    expect((await push(point({ recordedAt: new Date(Date.now() + 3_600_000).toISOString() }))).status).toBe(400);
    expect((await push(point({ recordedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }))).status).toBe(400);
    expect((await push({ points: Array.from({ length: 101 }, () => point()) })).status).toBe(400);
    const older = new Date(Date.now() - 120_000).toISOString();
    expect((await push({ points: [point({ recordedAt: older, latitude: 31.5 }), point({ latitude: 31.6, longitude: 74.4 })] })).body).toEqual({ accepted: 2 });
    expect((await push(point({ recordedAt: older, latitude: 30 }))).status).toBe(202); // late arrival, not the latest
    // Append-only in the database.
    await expect(t.prisma.vehicleLocation.updateMany({ where: { vehicleId: ids.vehicle }, data: { latitude: 0 } })).rejects.toThrow(/append-only/);
  });

  it('shows the last known position on vehicles and routes, within the campus', async () => {
    const vehicles = await manager.get('/transport/vehicles');
    const v = vehicles.body.items.find((x: { id: string }) => x.id === ids.vehicle);
    expect(v.lastLocation).toMatchObject({ latitude: 31.6, longitude: 74.4, speedKmh: 32.5 });
    expect(new Date(v.lastLocation.recordedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    await manager.post('/transport/routes', { campusId: org.campuses.a, name: 'North', vehicleId: ids.vehicle, stops: [{ name: 'Gate', fare: 1000 }] });
    const routes = await manager.get('/transport/routes');
    expect(routes.body.items[0].vehicle.lastLocation).toMatchObject({ latitude: 31.6 });
    expect((await manager.get(`/transport/vehicles/${ids.vehicle}/trackers`)).body.lastLocation).toMatchObject({ longitude: 74.4 });
    expect((await otherManager.get(`/transport/vehicles/${ids.vehicle}/trackers`)).status).toBe(404);
    const theirs = await otherManager.get('/transport/vehicles');
    expect(theirs.body.items.map((x: { id: string; lastLocation: unknown }) => [x.id, x.lastLocation])).toEqual([[ids.vehicleB, null]]);
  });

  it('limits how often a device sends', async () => {
    const d = await manager.post(`/transport/vehicles/${ids.vehicle}/trackers`, { name: 'Phone' });
    const statuses: number[] = [];
    for (let i = 0; i < 62; i++) statuses.push((await push(point(), `Bearer ${d.body.token}`)).status);
    expect(statuses.filter((s) => s === 202).length).toBeLessThanOrEqual(60);
    expect(statuses).toContain(429);
  });

  it('stops a revoked device and removes old positions', async () => {
    expect((await teacher.post(`/transport/trackers/${ids.tracker}/revoke`)).status).toBe(403);
    expect((await manager.post(`/transport/trackers/${ids.tracker}/revoke`)).status).toBe(204);
    expect((await manager.post(`/transport/trackers/${ids.tracker}/revoke`)).status).toBe(409);
    expect((await push(point())).status).toBe(401);
    const before = await t.prisma.vehicleLocation.count({ where: { vehicleId: ids.vehicle } });
    const removed = await t.app.get(VehicleLocationsService).cleanup(new Date(Date.now() + 31 * 86_400_000));
    expect(removed).toBeGreaterThanOrEqual(before);
    expect(await t.prisma.vehicleLocation.count({ where: { vehicleId: ids.vehicle } })).toBe(0);
  });
});
