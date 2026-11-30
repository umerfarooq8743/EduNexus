import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrganization,
  createTestApp,
  createUser,
  loginAs,
  type Client,
  type OrgFixture,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const user = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
  admin = await loginAs(t.app, user.email);
});
afterAll(() => t.close());

describe('academic years', () => {
  it('creates years, formats dates and keeps a single current year', async () => {
    const y1 = await admin.post('/master-data/academic-years', {
      name: '2026-27',
      code: 'ay2627',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      isCurrent: true,
    });
    expect(y1.status).toBe(201);
    expect(y1.body).toMatchObject({
      code: 'AY2627',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      isCurrent: true,
    });

    const y2 = await admin.post('/master-data/academic-years', {
      name: '2027-28',
      code: 'AY2728',
      startDate: '2027-04-01',
      endDate: '2028-03-31',
      isCurrent: true,
    });
    expect(y2.status).toBe(201);
    const first = await admin.get(`/master-data/academic-years/${y1.body.id}`);
    expect(first.body.isCurrent).toBe(false);

    // The current year cannot be deactivated.
    expect(
      (await admin.patch(`/master-data/academic-years/${y2.body.id}/status`, { isActive: false }))
        .status,
    ).toBe(400);
  });

  it('rejects invalid ranges on create and on partial update', async () => {
    expect(
      (
        await admin.post('/master-data/academic-years', {
          name: 'Bad',
          code: 'BAD',
          startDate: '2027-01-01',
          endDate: '2026-01-01',
        })
      ).status,
    ).toBe(400);
    const y = await admin.post('/master-data/academic-years', {
      name: '2030',
      code: 'AY30',
      startDate: '2030-04-01',
      endDate: '2031-03-31',
    });
    const res = await admin.patch(`/master-data/academic-years/${y.body.id}`, {
      endDate: '2030-01-01',
    });
    expect(res.status).toBe(400);
  });

  it('keeps terms within their academic year and blocks deleting a year with terms', async () => {
    const y = await admin.post('/master-data/academic-years', {
      name: '2031',
      code: 'AY31',
      startDate: '2031-04-01',
      endDate: '2032-03-31',
    });
    const outside = await admin.post('/master-data/academic-sessions', {
      academicYearId: y.body.id,
      name: 'T1',
      code: 'T1',
      startDate: '2031-03-01',
      endDate: '2031-08-31',
    });
    expect(outside.status).toBe(400);
    const term = await admin.post('/master-data/academic-sessions', {
      academicYearId: y.body.id,
      name: 'Term 1',
      code: 'T1',
      startDate: '2031-04-01',
      endDate: '2031-08-31',
    });
    expect(term.status).toBe(201);
    expect(term.body.academicYear.id).toBe(y.body.id);

    const del = await admin.delete(`/master-data/academic-years/${y.body.id}`);
    expect(del.status).toBe(409);
    expect(del.body.message).toMatch(/linked to other records/);
  });
});

describe('classes and sections', () => {
  it('derives the section campus from its class and validates room ownership', async () => {
    const cls = await admin.post('/master-data/classes', {
      campusId: org.campuses.a,
      name: 'Grade 1',
      code: 'g1',
      gradeLevel: 1,
    });
    expect(cls.status).toBe(201);
    const roomB = await admin.post('/master-data/rooms', {
      campusId: org.campuses.b,
      name: 'Room B1',
      code: 'B1',
    });
    expect(roomB.status).toBe(201);

    const wrongRoom = await admin.post('/master-data/sections', {
      classId: cls.body.id,
      name: 'A',
      code: 'A',
      roomId: roomB.body.id,
    });
    expect(wrongRoom.status).toBe(400);

    const section = await admin.post('/master-data/sections', {
      classId: cls.body.id,
      name: 'A',
      code: 'A',
      capacity: 35,
    });
    expect(section.status).toBe(201);
    expect(section.body.campusId).toBe(org.campuses.a);
    expect(section.body.schoolClass.name).toBe('Grade 1');

    // Duplicate section code within a class → friendly 409.
    const dup = await admin.post('/master-data/sections', {
      classId: cls.body.id,
      name: 'A again',
      code: 'a',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe('A record with the same code already exists.');

    // A class with sections cannot be deleted; it can be deactivated.
    expect((await admin.delete(`/master-data/classes/${cls.body.id}`)).status).toBe(409);
    const deactivated = await admin.patch(`/master-data/classes/${cls.body.id}/status`, {
      isActive: false,
    });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.isActive).toBe(false);
    const activeOnly = await admin.get('/master-data/classes?isActive=true');
    expect(activeOnly.body.items.find((c: { id: string }) => c.id === cls.body.id)).toBeUndefined();
  });

  it('supports search, sorting whitelist and pagination', async () => {
    for (let g = 2; g <= 6; g++) {
      await admin.post('/master-data/classes', {
        campusId: org.campuses.b,
        name: `Grade ${g}`,
        code: `G${g}`,
        gradeLevel: g,
      });
    }
    const page = await admin.get(
      '/master-data/classes?campusId=' +
        org.campuses.b +
        '&pageSize=2&page=2&sortBy=gradeLevel&sortOrder=desc',
    );
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ total: 5, page: 2, pageSize: 2, pageCount: 3 });
    expect(page.body.items.map((c: { gradeLevel: number }) => c.gradeLevel)).toEqual([4, 3]);
    expect((await admin.get('/master-data/classes?sortBy=organizationId')).status).toBe(400);
    const search = await admin.get('/master-data/classes?search=grade%205');
    expect(search.body.items.map((c: { name: string }) => c.name)).toEqual(['Grade 5']);
  });
});

describe('shifts and periods', () => {
  it('rejects periods outside the shift or overlapping each other', async () => {
    const shift = await admin.post('/master-data/shifts', {
      campusId: org.campuses.a,
      name: 'Morning',
      code: 'AM',
      startTime: '08:00',
      endTime: '13:00',
      workingDays: ['MON', 'TUE'],
    });
    expect(shift.status).toBe(201);
    const p1 = await admin.post('/master-data/periods', {
      shiftId: shift.body.id,
      name: 'P1',
      startTime: '08:00',
      endTime: '08:40',
    });
    expect(p1.status).toBe(201);
    expect(p1.body.campusId).toBe(org.campuses.a);
    // Back-to-back is fine.
    expect(
      (
        await admin.post('/master-data/periods', {
          shiftId: shift.body.id,
          name: 'P2',
          startTime: '08:40',
          endTime: '09:20',
        })
      ).status,
    ).toBe(201);
    const overlap = await admin.post('/master-data/periods', {
      shiftId: shift.body.id,
      name: 'Bad',
      startTime: '09:00',
      endTime: '09:30',
    });
    expect(overlap.status).toBe(400);
    expect(overlap.body.message).toMatch(/overlaps with "P2"/);
    const outside = await admin.post('/master-data/periods', {
      shiftId: shift.body.id,
      name: 'Late',
      startTime: '12:40',
      endTime: '13:20',
    });
    expect(outside.status).toBe(400);
    // Shrinking the shift so a period falls outside is blocked.
    expect(
      (await admin.patch(`/master-data/shifts/${shift.body.id}`, { startTime: '08:30' })).status,
    ).toBe(400);
  });
});

describe('grading scales', () => {
  it('stores bands, replaces them on update and keeps a single default', async () => {
    const s1 = await admin.post('/master-data/grading-scales', {
      name: 'Standard',
      isDefault: true,
      bands: [
        { grade: 'A', minPercent: 80, maxPercent: 100, gradePoint: 4 },
        { grade: 'F', minPercent: 0, maxPercent: 79.99, isPassing: false },
      ],
    });
    expect(s1.status).toBe(201);
    expect(s1.body.bands.map((b: { grade: string }) => b.grade)).toEqual(['A', 'F']);
    expect(s1.body.bands[0].minPercent).toBe(80);

    const updated = await admin.patch(`/master-data/grading-scales/${s1.body.id}`, {
      bands: [
        { grade: 'P', minPercent: 50, maxPercent: 100 },
        { grade: 'F', minPercent: 0, maxPercent: 49.99, isPassing: false },
      ],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.bands.map((b: { grade: string }) => b.grade)).toEqual(['P', 'F']);

    const s2 = await admin.post('/master-data/grading-scales', {
      name: 'Alt',
      isDefault: true,
      bands: [{ grade: 'X', minPercent: 0, maxPercent: 100 }],
    });
    expect(s2.status).toBe(201);
    expect((await admin.get(`/master-data/grading-scales/${s1.body.id}`)).body.isDefault).toBe(
      false,
    );
  });
});

describe('lookups', () => {
  it('protects built-in values and allows custom ones', async () => {
    const list = await admin.get('/master-data/lookups?type=PAYMENT_METHOD');
    expect(list.body.items.map((l: { code: string }) => l.code)).toContain('CASH');
    const cash = list.body.items.find((l: { code: string }) => l.code === 'CASH');
    expect((await admin.delete(`/master-data/lookups/${cash.id}`)).status).toBe(400);
    expect((await admin.patch(`/master-data/lookups/${cash.id}`, { code: 'MONEY' })).status).toBe(
      400,
    );
    expect(
      (await admin.patch(`/master-data/lookups/${cash.id}`, { label: 'Cash (counter)' })).status,
    ).toBe(200);

    const custom = await admin.post('/master-data/lookups', {
      type: 'PAYMENT_METHOD',
      code: 'wallet',
      label: 'Mobile wallet',
    });
    expect(custom.status).toBe(201);
    expect((await admin.delete(`/master-data/lookups/${custom.body.id}`)).status).toBe(204);
  });
});

describe('audit trail', () => {
  it('records create/update/delete with before/after and is append-only', async () => {
    const dept = await admin.post('/master-data/departments', { name: 'Robotics', code: 'ROBO' });
    await admin.patch(`/master-data/departments/${dept.body.id}`, { name: 'Robotics & AI' });
    await admin.delete(`/master-data/departments/${dept.body.id}`);

    const timeline = await admin.get(`/audit-logs/timeline/Department/${dept.body.id}`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.map((e: { action: string }) => e.action)).toEqual([
      'DELETE',
      'UPDATE',
      'CREATE',
    ]);
    const update = timeline.body.find((e: { action: string }) => e.action === 'UPDATE');
    expect(update.changes.name).toEqual({ from: 'Robotics', to: 'Robotics & AI' });
    expect(update.actorName).toBe('Test User');

    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { entityId: dept.body.id } });
    await expect(
      t.prisma.auditLog.update({ where: { id: row.id }, data: { summary: 'tampered' } }),
    ).rejects.toThrow();
    await expect(t.prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
    expect((await t.prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } })).summary).not.toBe(
      'tampered',
    );
  });

  it('scopes audit visibility for campus users', async () => {
    const user = await createUser(t.prisma, org, [
      { role: 'campus_administrator', campusId: org.campuses.a },
    ]);
    const campusAdmin = await loginAs(t.app, user.email);
    await campusAdmin.post('/master-data/rooms', {
      campusId: org.campuses.a,
      name: 'A-Lab',
      code: 'ALAB',
    });
    await admin.post('/master-data/rooms', {
      campusId: org.campuses.b,
      name: 'B-Lab',
      code: 'BLAB',
    });
    const logs = await campusAdmin.get('/audit-logs?entityType=Room&pageSize=100');
    expect(logs.status).toBe(200);
    expect(logs.body.items.length).toBeGreaterThan(0);
    expect(logs.body.items.every((l: { campusId: string }) => l.campusId === org.campuses.a)).toBe(
      true,
    );
  });
});

describe('roles and users', () => {
  it('clones a system role into an editable custom role', async () => {
    const clone = await admin.post(`/roles/${org.roles.teacher}/clone`, { name: 'Senior Teacher' });
    expect(clone.status).toBe(201);
    expect(clone.body.permissions).toContain('marks:create');
    const edited = await admin.patch(`/roles/${clone.body.id}`, {
      permissions: [...clone.body.permissions, 'marks:approve'],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.permissions).toContain('marks:approve');
  });

  it('invites a user, emails an invitation and activates on acceptance', async () => {
    const invite = await admin.post('/users', {
      firstName: 'Ali',
      lastName: 'Raza',
      email: 'ali.raza@test.local',
      roleAssignments: [{ roleId: org.roles.teacher, campusId: org.campuses.a }],
    });
    expect(invite.status).toBe(201);
    expect(invite.body.status).toBe('INVITED');
    const { tokenFromMail, Client } = await import('./helpers.js');
    const token = tokenFromMail(t.mail, 'ali.raza@test.local');
    const accept = await new Client(t.app).post('/auth/accept-invitation', {
      token,
      password: 'Welcome-2026!',
      confirmPassword: 'Welcome-2026!',
    });
    expect(accept.status).toBe(204);
    const login = await new Client(t.app).login('ali.raza@test.local', 'Welcome-2026!');
    expect(login.status).toBe(200);
  });

  it('replaces role assignments while keeping revoked history', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const res = await admin.put(`/users/${user.id}/roles`, {
      roleAssignments: [{ roleId: org.roles.class_teacher, campusId: org.campuses.a }],
    });
    expect(res.status).toBe(200);
    expect(res.body.roles.map((r: { role: { name: string } }) => r.role.name)).toEqual([
      'Class Teacher',
    ]);
    const history = await admin.get(`/users/${user.id}/role-history`);
    expect(history.body).toHaveLength(2);
    expect(
      history.body.filter((h: { revokedAt: string | null }) => h.revokedAt !== null),
    ).toHaveLength(1);
  });

  it('suspends a user and kills their sessions', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const victim = await loginAs(t.app, user.email);
    expect((await admin.post(`/users/${user.id}/suspend`)).status).toBe(201);
    expect((await victim.get('/auth/me')).status).toBe(401);
    expect((await admin.post(`/users/${user.id}/reactivate`)).status).toBe(201);
  });

  it('refuses to delete a role that is still assigned', async () => {
    const role = await admin.post('/roles', { name: 'Temp', permissions: ['students:view'] });
    await createUser(t.prisma, org, [{ role: role.body.id, campusId: null }]);
    expect((await admin.delete(`/roles/${role.body.id}`)).status).toBe(409);
  });
});
