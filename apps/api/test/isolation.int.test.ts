import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrganization,
  createTestApp,
  createUser,
  loginAs,
  type OrgFixture,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let other: OrgFixture;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  other = await createOrganization(t.prisma);
  for (const [o, label] of [
    [org, 'Org1'],
    [other, 'Org2'],
  ] as const) {
    for (const campusId of [o.campuses.a, o.campuses.b]) {
      await t.prisma.schoolClass.create({
        data: {
          organizationId: o.organizationId,
          campusId,
          name: `${label} Grade 1`,
          code: 'G1',
          gradeLevel: 1,
        },
      });
    }
    await t.prisma.department.create({
      data: { organizationId: o.organizationId, name: `${label} Science`, code: 'SCI' },
    });
  }
});
afterAll(() => t.close());

describe('deny by default', () => {
  it('rejects unauthenticated requests to protected routes', async () => {
    const res = await new (await import('./helpers.js')).Client(t.app).get('/campuses');
    expect(res.status).toBe(401);
  });

  it('forbids routes the role does not cover', async () => {
    const teacher = await createUser(t.prisma, org, [
      { role: 'teacher', campusId: org.campuses.a },
    ]);
    const client = await loginAs(t.app, teacher.email);
    expect((await client.get('/users')).status).toBe(403);
    expect((await client.get('/roles')).status).toBe(403);
    expect((await client.get('/audit-logs')).status).toBe(403);
    expect((await client.post('/master-data/departments', { name: 'X', code: 'X' })).status).toBe(
      403,
    );
  });

  it('forbids platform routes for tenant administrators', async () => {
    const admin = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
    const client = await loginAs(t.app, admin.email);
    expect((await client.get('/platform/organizations')).status).toBe(403);
  });

  it('ignores expired role assignments', async () => {
    const temp = await createUser(t.prisma, org, [
      {
        role: 'campus_administrator',
        campusId: org.campuses.a,
        expiresAt: new Date(Date.now() - 60_000),
      },
    ]);
    const client = await loginAs(t.app, temp.email);
    expect((await client.get('/master-data/classes')).status).toBe(403);
    const me = await client.get('/auth/me');
    expect(me.body.permissions).toEqual([]);
  });

  it('honours temporary assignments until they expire', async () => {
    const temp = await createUser(t.prisma, org, [
      {
        role: 'campus_administrator',
        campusId: org.campuses.a,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    ]);
    const client = await loginAs(t.app, temp.email);
    expect((await client.get('/master-data/classes')).status).toBe(200);
  });
});

describe('campus isolation', () => {
  let campusAdmin: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    const user = await createUser(t.prisma, org, [
      { role: 'campus_administrator', campusId: org.campuses.a },
    ]);
    campusAdmin = await loginAs(t.app, user.email);
  });

  it('lists only records of assigned campuses', async () => {
    const res = await campusAdmin.get('/master-data/classes');
    expect(res.status).toBe(200);
    expect(res.body.items.map((c: { campusId: string }) => c.campusId)).toEqual([org.campuses.a]);
  });

  it('forbids selecting an unassigned campus context', async () => {
    expect((await campusAdmin.get('/master-data/classes', org.campuses.b)).status).toBe(403);
    expect((await campusAdmin.get('/master-data/classes', 'not-a-uuid')).status).toBe(403);
  });

  it('returns 404 for a record in another campus (no existence disclosure)', async () => {
    const foreign = await t.prisma.schoolClass.findFirstOrThrow({
      where: { campusId: org.campuses.b },
    });
    expect((await campusAdmin.get(`/master-data/classes/${foreign.id}`)).status).toBe(404);
    expect(
      (await campusAdmin.patch(`/master-data/classes/${foreign.id}`, { name: 'Hacked' })).status,
    ).toBe(404);
    expect((await campusAdmin.delete(`/master-data/classes/${foreign.id}`)).status).toBe(404);
    const after = await t.prisma.schoolClass.findUniqueOrThrow({ where: { id: foreign.id } });
    expect(after.name).not.toBe('Hacked');
  });

  it('cannot create records in another campus', async () => {
    const res = await campusAdmin.post('/master-data/classes', {
      campusId: org.campuses.b,
      name: 'Grade 9',
      code: 'G9',
      gradeLevel: 9,
    });
    expect(res.status).toBe(403);
  });

  it('regression: cannot read or modify another campus profile by id', async () => {
    const get = await campusAdmin.get(`/campuses/${org.campuses.b}`);
    expect(get.status).toBe(404);
    const patch = await campusAdmin.patch(`/campuses/${org.campuses.b}`, { name: 'Taken over' });
    expect(patch.status).toBe(404);
    const campus = await t.prisma.campus.findUniqueOrThrow({ where: { id: org.campuses.b } });
    expect(campus.name).toBe('Campus B');
    const own = await campusAdmin.get(`/campuses/${org.campuses.a}`);
    expect(own.status).toBe(200);
    expect(own.body.id).toBe(org.campuses.a);
  });

  it('cannot change organization-level master data', async () => {
    expect(
      (await campusAdmin.post('/master-data/subjects', { name: 'Drama', code: 'DRM' })).status,
    ).toBe(403);
  });

  it('cannot activate or deactivate its own campus', async () => {
    expect(
      (await campusAdmin.patch(`/campuses/${org.campuses.a}`, { status: 'INACTIVE' })).status,
    ).toBe(403);
  });

  it('sees only its campuses in the campus list', async () => {
    const res = await campusAdmin.get('/campuses');
    expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([org.campuses.a]);
  });
});

describe('organization isolation', () => {
  let orgAdmin: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    const user = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
    orgAdmin = await loginAs(t.app, user.email);
  });

  it('never lists another organization’s data', async () => {
    const classes = await orgAdmin.get('/master-data/classes?pageSize=100');
    expect(
      classes.body.items.every(
        (c: { organizationId: string }) => c.organizationId === org.organizationId,
      ),
    ).toBe(true);
    const depts = await orgAdmin.get('/master-data/departments');
    expect(depts.body.items.map((d: { name: string }) => d.name)).toEqual(['Org1 Science']);
  });

  it('cannot read, edit or delete another organization’s records by id', async () => {
    const foreignClass = await t.prisma.schoolClass.findFirstOrThrow({
      where: { organizationId: other.organizationId },
    });
    const foreignDept = await t.prisma.department.findFirstOrThrow({
      where: { organizationId: other.organizationId },
    });
    expect((await orgAdmin.get(`/master-data/classes/${foreignClass.id}`)).status).toBe(404);
    expect(
      (await orgAdmin.patch(`/master-data/departments/${foreignDept.id}`, { name: 'Mine now' }))
        .status,
    ).toBe(404);
    expect((await orgAdmin.delete(`/master-data/departments/${foreignDept.id}`)).status).toBe(404);
    expect((await orgAdmin.get(`/campuses/${other.campuses.a}`)).status).toBe(404);
  });

  it('cannot select another organization’s campus as context', async () => {
    expect((await orgAdmin.get('/master-data/classes', other.campuses.a)).status).toBe(403);
  });

  it('cannot create records pointing at another organization’s campus', async () => {
    const res = await orgAdmin.post('/master-data/classes', {
      campusId: other.campuses.a,
      name: 'Grade 2',
      code: 'G2',
      gradeLevel: 2,
    });
    expect(res.status).toBe(403);
  });

  it('cannot assign another organization’s role or campus to a user', async () => {
    const res = await orgAdmin.post('/users', {
      firstName: 'X',
      lastName: 'Y',
      email: 'cross-org@test.local',
      roleAssignments: [{ roleId: other.roles.teacher, campusId: null }],
    });
    expect(res.status).toBe(400);
    const res2 = await orgAdmin.post('/users', {
      firstName: 'X',
      lastName: 'Y',
      email: 'cross-org2@test.local',
      roleAssignments: [{ roleId: org.roles.teacher, campusId: other.campuses.a }],
    });
    expect(res2.status).toBe(400);
  });

  it('ignores the organization override header for tenant users', async () => {
    const res = await orgAdmin
      .get('/master-data/departments')
      .set('x-organization-id', other.organizationId);
    expect(res.body.items.map((d: { name: string }) => d.name)).toEqual(['Org1 Science']);
  });
});

describe('privilege escalation prevention', () => {
  it('campus admin cannot create roles (organization-level)', async () => {
    const user = await createUser(t.prisma, org, [
      { role: 'campus_administrator', campusId: org.campuses.a },
    ]);
    const client = await loginAs(t.app, user.email);
    expect(
      (await client.post('/roles', { name: 'Mega', permissions: ['payroll:view'] })).status,
    ).toBe(403);
  });

  it('a role editor cannot grant permissions they do not hold', async () => {
    // Custom role that can manage roles but holds no payroll access.
    const limited = await t.prisma.role.create({
      data: {
        organizationId: org.organizationId,
        name: 'Role Manager',
        permissions: {
          createMany: {
            data: ['roles:view', 'roles:create', 'roles:edit', 'students:view'].map(
              (permissionKey) => ({ permissionKey }),
            ),
          },
        },
      },
    });
    const user = await createUser(t.prisma, org, [{ role: limited.id, campusId: null }]);
    const client = await loginAs(t.app, user.email);
    const denied = await client.post('/roles', {
      name: 'Payroll Peek',
      permissions: ['payroll:view'],
    });
    expect(denied.status).toBe(403);
    const allowed = await client.post('/roles', {
      name: 'Student Viewer',
      permissions: ['students:view'],
    });
    expect(allowed.status).toBe(201);
  });

  it('campus user manager cannot assign roles organization-wide or at other campuses', async () => {
    const user = await createUser(t.prisma, org, [
      { role: 'campus_administrator', campusId: org.campuses.a },
    ]);
    const client = await loginAs(t.app, user.email);
    const base = { firstName: 'New', lastName: 'Teacher' };
    const orgWide = await client.post('/users', {
      ...base,
      email: 'esc1@test.local',
      roleAssignments: [{ roleId: org.roles.teacher, campusId: null }],
    });
    expect(orgWide.status).toBe(403);
    const otherCampus = await client.post('/users', {
      ...base,
      email: 'esc2@test.local',
      roleAssignments: [{ roleId: org.roles.teacher, campusId: org.campuses.b }],
    });
    expect(otherCampus.status).toBe(403);
    const ownAdmin = await client.post('/users', {
      ...base,
      email: 'esc3@test.local',
      roleAssignments: [{ roleId: org.roles.organization_admin, campusId: org.campuses.a }],
    });
    expect(ownAdmin.status).toBe(403);
    const ok = await client.post('/users', {
      ...base,
      email: 'esc4@test.local',
      roleAssignments: [{ roleId: org.roles.teacher, campusId: org.campuses.a }],
    });
    expect(ok.status).toBe(201);
  });

  it('campus admin cannot suspend an organization-wide administrator', async () => {
    const admin = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
    const user = await createUser(t.prisma, org, [
      { role: 'campus_administrator', campusId: org.campuses.a },
    ]);
    const client = await loginAs(t.app, user.email);
    // The org admin is not even visible to the campus admin.
    expect((await client.post(`/users/${admin.id}/suspend`)).status).toBe(404);
  });

  it('users cannot suspend or delete themselves', async () => {
    const admin = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
    const client = await loginAs(t.app, admin.email);
    expect((await client.post(`/users/${admin.id}/suspend`)).status).toBe(403);
    expect((await client.delete(`/users/${admin.id}`)).status).toBe(403);
  });

  it('system roles cannot be edited or deleted', async () => {
    const admin = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
    const client = await loginAs(t.app, admin.email);
    expect(
      (await client.patch(`/roles/${org.roles.teacher}`, { permissions: ['payroll:view'] })).status,
    ).toBe(400);
    expect((await client.delete(`/roles/${org.roles.teacher}`)).status).toBe(400);
  });
});
