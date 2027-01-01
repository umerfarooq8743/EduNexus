import { MAX_DEVICE_PUSH_PUNCHES, VEHICLE_LOCATION_BATCH_MAX, VEHICLE_LOCATION_FUTURE_SECONDS, zonedDateTime } from '@school/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

// Edge cases of the two device-token endpoints (attendance clocks and vehicle trackers): exact batch limits,
// tokens of another organization or of the other kind of device, year-end local dates and invalid query values.

const TZ = 'Asia/Karachi';
let t: TestApp;
let org: OrgFixture;
let other: OrgFixture;
let hr: Client;
let hrOther: Client;
let transport: Client;
let transportOther: Client;
const tok = {} as Record<'device' | 'deviceOther' | 'tracker' | 'trackerOther', string>;
const ids = {} as Record<'device' | 'deviceOther' | 'tracker' | 'trackerOther' | 'vehicle' | 'vehicleOther' | 'employee', string>;
let employeeNumber = '';
let otherEmployeeNumber = '';

const server = () => t.app.getHttpServer();
const punch = (token: string, body: object) => request(server()).post('/api/v1/staff-attendance/devices/punches').set('Authorization', `Bearer ${token}`).send(body);
const locate = (token: string, body: object) => request(server()).post('/api/v1/transport/locations').set('Authorization', `Bearer ${token}`).send(body);
const point = (over: object = {}) => ({ latitude: 24.8607, longitude: 67.0011, recordedAt: new Date().toISOString(), ...over });

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  other = await createOrganization(t.prisma);
  for (const o of [org, other]) await t.prisma.organization.update({ where: { id: o.organizationId }, data: { timezone: TZ } });
  const as = async (o: OrgFixture, role: string) => loginAs(t.app, (await createUser(t.prisma, o, [{ role, campusId: o.campuses.a }])).email);
  hr = await as(org, 'hr_manager');
  hrOther = await as(other, 'hr_manager');
  transport = await as(org, 'transport_manager');
  transportOther = await as(other, 'transport_manager');
  const year = Number(zonedDateTime(new Date(), TZ).date.slice(0, 4));

  for (const [o, client, key] of [[org, hr, 'device'], [other, hrOther, 'deviceOther']] as const) {
    expect((await client.put('/staff-attendance/clock-settings', { campusId: o.campuses.a, startTime: '08:00', graceMinutes: 10 })).status).toBe(200);
    const e = await client.post('/employees', { campusId: o.campuses.a, gender: 'MALE', joinDate: `${year - 3}-01-10`, firstName: 'Edge', lastName: 'Case' });
    expect(e.status).toBe(201);
    if (o === org) {
      employeeNumber = e.body.employeeNumber;
      ids.employee = e.body.id;
    } else otherEmployeeNumber = e.body.employeeNumber;
    const d = await client.post('/staff-attendance/devices', { campusId: o.campuses.a, name: 'Gate' });
    tok[key] = d.body.token;
    ids[key] = d.body.device.id;
  }
  for (const [o, client, v, k] of [[org, transport, 'vehicle', 'tracker'], [other, transportOther, 'vehicleOther', 'trackerOther']] as const) {
    ids[v] = (await client.post('/transport/vehicles', { campusId: o.campuses.a, registrationNumber: `EDGE ${v.length}`, capacity: 10, driverName: 'Driver', driverPhone: '0300-1112223' })).body.id;
    const tr = await client.post(`/transport/vehicles/${ids[v]}/trackers`, { name: 'GPS' });
    tok[k] = tr.body.token;
    ids[k] = tr.body.id;
  }
});
afterAll(() => t.close());

describe('attendance device push: limits and isolation', () => {
  it(`accepts exactly ${MAX_DEVICE_PUSH_PUNCHES} punches and refuses ${MAX_DEVICE_PUSH_PUNCHES + 1} before storing anything`, async () => {
    const before = await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } });
    const rows = (n: number) => Array.from({ length: n }, () => ({ employeeNumber: 'NOBODY', timestamp: '2026-01-05 08:00' }));
    const over = await punch(tok.device, { punches: rows(MAX_DEVICE_PUSH_PUNCHES + 1) });
    expect(over.status).toBe(400);
    const max = await punch(tok.device, { punches: rows(MAX_DEVICE_PUSH_PUNCHES) });
    expect(max.status).toBe(200);
    expect(max.body).toMatchObject({ received: MAX_DEVICE_PUSH_PUNCHES, stored: 0 });
    expect(max.body.rejected).toHaveLength(MAX_DEVICE_PUSH_PUNCHES);
    expect(await t.prisma.attendancePunch.count({ where: { organizationId: org.organizationId } })).toBe(before);
  });

  it("never stores a punch for another organization's employee", async () => {
    const r = await punch(tok.device, { punches: [{ employeeNumber: otherEmployeeNumber, timestamp: '2026-01-05 08:00' }] });
    // Employee numbers are per organization; the other one's may coincide with ours, so only check nothing leaked across.
    expect(r.status).toBe(200);
    expect(await t.prisma.attendancePunch.count({ where: { organizationId: other.organizationId } })).toBe(0);
    const theirs = await t.prisma.attendancePunch.findMany({ where: { deviceId: ids.device }, select: { organizationId: true } });
    expect(theirs.every((p) => p.organizationId === org.organizationId)).toBe(true);
  });

  it("hides and protects another organization's devices", async () => {
    expect((await hrOther.get('/staff-attendance/devices')).body.items.map((d: { id: string }) => d.id)).toEqual([ids.deviceOther]);
    expect((await hrOther.post(`/staff-attendance/devices/${ids.device}/revoke`)).status).toBe(404);
    expect((await hrOther.get(`/staff-attendance/punches?deviceId=${ids.device}`)).body.items).toHaveLength(0);
  });

  it("refuses a tracker's token, a token with a changed character, and an empty bearer", async () => {
    expect((await punch(tok.tracker, { punches: [{ employeeNumber, timestamp: '2026-01-05 08:00' }] })).status).toBe(401);
    const flipped = tok.device.slice(0, -1) + (tok.device.endsWith('A') ? 'B' : 'A');
    expect((await punch(flipped, { punches: [{ employeeNumber, timestamp: '2026-01-05 08:00' }] })).status).toBe(401);
    const empty = await request(server()).post('/api/v1/staff-attendance/devices/punches').set('Authorization', 'Bearer ').send({});
    expect(empty.status).toBe(401);
    expect(JSON.stringify(empty.body)).not.toMatch(/at .*\.(ts|js):\d+/); // no stack trace
  });

  it('files a punch at local midnight of New Year under the new year', async () => {
    const year = Number(zonedDateTime(new Date(), TZ).date.slice(0, 4)) - 1;
    // 19:00Z on 31 Dec is 00:00 on 1 Jan in Karachi; 18:59:59Z is still 31 Dec.
    const r = await punch(tok.device, {
      punches: [
        { employeeNumber, timestamp: `${year}-12-31T18:59:59Z` },
        { employeeNumber, timestamp: `${year}-12-31T19:00:00Z` },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.stored).toBe(2);
    const rows = await t.prisma.attendancePunch.findMany({ where: { employeeId: ids.employee, punchedAt: { gte: new Date(`${year}-12-31T00:00:00Z`), lt: new Date(`${year + 1}-01-02T00:00:00Z`) } }, orderBy: { punchedAt: 'asc' }, select: { localDate: true, localTime: true } });
    expect(rows.map((p) => [p.localDate.toISOString().slice(0, 10), p.localTime])).toEqual([
      [`${year}-12-31`, '23:59:59'],
      [`${year + 1}-01-01`, '00:00:00'],
    ]);
    // Sending the same two again is a no-op.
    const again = await punch(tok.device, { punches: [{ employeeNumber, timestamp: `${year}-12-31T19:00:00Z` }, { employeeNumber, timestamp: `${year + 1}-01-01 00:00:00` }] });
    expect(again.body).toMatchObject({ stored: 0, duplicates: 2 });
  });

  it('refuses invalid query values', async () => {
    expect((await hr.get('/staff-attendance/devices?isActive=maybe')).status).toBe(400);
    expect((await hr.get('/staff-attendance/punches?deviceId=not-a-uuid')).status).toBe(400);
    expect((await hr.get('/staff-attendance/punches?date=2026-02-30')).status).toBe(400);
    expect((await hr.put('/staff-attendance/clock-settings', { campusId: org.campuses.a, startTime: '24:00', graceMinutes: 10 })).status).toBe(400);
  });
});

describe('vehicle tracker push: limits and isolation', () => {
  it(`accepts exactly ${VEHICLE_LOCATION_BATCH_MAX} points`, async () => {
    const r = await locate(tok.tracker, { points: Array.from({ length: VEHICLE_LOCATION_BATCH_MAX }, () => point()) });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ accepted: VEHICLE_LOCATION_BATCH_MAX });
  });

  it(`allows a clock up to ${VEHICLE_LOCATION_FUTURE_SECONDS} seconds fast, not more`, async () => {
    expect((await locate(tok.tracker, point({ recordedAt: new Date(Date.now() + (VEHICLE_LOCATION_FUTURE_SECONDS - 60) * 1000).toISOString() }))).status).toBe(202);
    expect((await locate(tok.tracker, point({ recordedAt: new Date(Date.now() + (VEHICLE_LOCATION_FUTURE_SECONDS + 60) * 1000).toISOString() }))).status).toBe(400);
  });

  it("refuses an attendance device's token and keeps organizations apart", async () => {
    expect((await locate(tok.device, point())).status).toBe(401);
    expect((await transportOther.get(`/transport/vehicles/${ids.vehicle}/trackers`)).status).toBe(404);
    expect((await transportOther.post(`/transport/trackers/${ids.tracker}/revoke`)).status).toBe(404);
    // The other organization's tracker writes only to its own vehicle.
    expect((await locate(tok.trackerOther, point({ latitude: 10 }))).status).toBe(202);
    expect(await t.prisma.vehicleLocation.count({ where: { vehicleId: ids.vehicle, latitude: 10 } })).toBe(0);
    expect(await t.prisma.vehicleLocation.count({ where: { vehicleId: ids.vehicleOther, organizationId: other.organizationId } })).toBe(1);
  });

  it('is not pushed to by a revoked tracker, even for a valid body', async () => {
    expect((await transport.post(`/transport/trackers/${ids.tracker}/revoke`)).status).toBe(204);
    expect((await locate(tok.tracker, point())).status).toBe(401);
    // Revoking one tracker does not affect another organization's.
    expect((await locate(tok.trackerOther, point())).status).toBe(202);
  });
});
