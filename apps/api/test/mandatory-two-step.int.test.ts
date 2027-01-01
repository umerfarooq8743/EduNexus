import { TWO_STEP_SETUP_REQUIRED } from '@school/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpAt } from '../src/modules/auth/totp.js';
import { Client, createOrganization, createTestApp, createUser, loginAs, PASSWORD, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client;
let adminId = '';
let accountant: { id: string; email: string };
let teacher: { id: string; email: string };

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const a = await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }]);
  adminId = a.id;
  admin = await loginAs(t.app, a.email);
  accountant = await createUser(t.prisma, org, [{ role: 'accountant', campusId: org.campuses.a }]);
  teacher = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
});
afterAll(() => t.close());

const policy = (roleIds: string[]) => admin.put('/organization/two-step', { roleIds });

/** Turns two-step sign-in on through the API, as the enrolment page does. Returns the secret. */
async function enrol(c: Client): Promise<string> {
  const setup = await c.post('/auth/mfa/setup', { password: PASSWORD });
  expect(setup.status).toBe(200);
  const secret = setup.body.secret as string;
  const on = await c.post('/auth/mfa/enable', { code: totpAt(secret, currentStep()) });
  expect(on.status).toBe(200);
  return secret;
}

const auditOf = (action: string, entityId: string) =>
  t.prisma.auditLog.findMany({ where: { action, entityId }, orderBy: { createdAt: 'desc' }, select: { summary: true, before: true, after: true, actorUserId: true } });

describe('mandatory two-step sign-in per role', () => {
  it('is configured only by organization-wide organization:configure holders', async () => {
    const schoolAdmin = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'school_administrator', campusId: null }])).email);
    const campusAdmin = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'campus_administrator', campusId: org.campuses.a }])).email);
    const teacherClient = await loginAs(t.app, teacher.email);
    for (const c of [schoolAdmin, campusAdmin, teacherClient]) {
      expect((await c.get('/organization/two-step')).status).toBe(403);
      expect((await c.put('/organization/two-step', { roleIds: [org.roles.accountant] })).status).toBe(403);
    }
    const res = await admin.get('/organization/two-step');
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    const row = res.body.roles.find((r: { id: string }) => r.id === org.roles.accountant);
    expect(row).toMatchObject({ name: 'Accountant', systemKey: 'accountant', required: false, holders: 1, holdersWithoutTwoStep: 1 });
  });

  it('refuses unknown roles, roles of other organizations and locking the administrator out', async () => {
    const other = await createOrganization(t.prisma);
    expect((await policy([other.roles.accountant])).status).toBe(400);
    expect((await policy(['not-a-uuid'])).status).toBe(400);
    expect((await policy([org.roles.accountant, org.roles.accountant])).status).toBe(400);
    const self = await policy([org.roles.organization_admin]);
    expect(self.status).toBe(409);
    expect(self.body.message).toMatch(/your own account first/);
    expect((await t.prisma.role.count({ where: { organizationId: org.organizationId, requireTwoStep: true } }))).toBe(0);
  });

  it('limits a holder who is already signed in at once, and audits the change', async () => {
    const before = await loginAs(t.app, accountant.email);
    expect((await before.get('/fee-vouchers', org.campuses.a)).status).toBe(200);

    const set = await policy([org.roles.accountant]);
    expect(set.status).toBe(200);
    expect(set.body.roles.find((r: { id: string }) => r.id === org.roles.accountant)).toMatchObject({ required: true, holdersWithoutTwoStep: 1 });
    const [entry] = await auditOf('TWO_STEP_POLICY_CHANGED', org.organizationId);
    expect(entry).toMatchObject({ summary: 'Two-step sign-in required for: Accountant', before: { requiredRoles: [] }, after: { requiredRoles: ['Accountant'] }, actorUserId: adminId });

    const blocked = await before.get('/fee-vouchers', org.campuses.a);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe(TWO_STEP_SETUP_REQUIRED);
    const me = await before.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ twoStepSetupRequired: true, permissions: [], roles: [], campuses: [] });
    expect((await before.get('/auth/mfa')).body).toMatchObject({ available: true, enabledAt: null, required: true, requiredBy: ['Accountant'] });

    // Setting the same list again changes nothing and isn't audited twice.
    expect((await policy([org.roles.accountant])).status).toBe(200);
    expect(await auditOf('TWO_STEP_POLICY_CHANGED', org.organizationId)).toHaveLength(1);
  });

  it('lets a holder reach only enrolment and sign-out until two-step sign-in is on', async () => {
    const c = new Client(t.app);
    const login = await c.login(accountant.email);
    expect(login.status).toBe(200);
    expect(login.body.twoStepSetupRequired).toBe(true);

    const closed = [
      c.get('/fee-vouchers', org.campuses.a),
      c.get('/students', org.campuses.a),
      c.get('/auth/sessions'),
      c.get('/auth/login-history'),
      c.patch('/auth/me', { firstName: 'Changed' }),
      c.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-Password-2026', confirmPassword: 'Another-Password-2026' }),
      c.post('/auth/sessions/revoke-others'),
      c.post('/auth/mfa/disable', { password: PASSWORD, code: '123456' }),
    ];
    for (const res of await Promise.all(closed)) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe(TWO_STEP_SETUP_REQUIRED);
    }
    // CSRF still applies to the open routes.
    expect((await c.agent.post('/api/v1/auth/mfa/setup').send({ password: PASSWORD })).status).toBe(403);

    await enrol(c);
    expect((await c.get('/fee-vouchers', org.campuses.a)).status).toBe(200);
    const me = await c.get('/auth/me');
    expect(me.body.twoStepSetupRequired).toBe(false);
    expect(me.body.permissions).toContain('fees:view');

    const [enabled] = await auditOf('MFA_ENABLED', accountant.id);
    expect(enabled?.summary).toBe('Turned on two-step sign-in (required for Accountant); other devices signed out');
    const login1 = await t.prisma.auditLog.findFirst({ where: { action: 'LOGIN', actorUserId: accountant.id }, orderBy: { createdAt: 'desc' }, skip: 0 });
    expect(login1?.summary).toMatch(/^Signed in; must turn on two-step sign-in first \(required for Accountant\)$/);
  });

  it("can't be turned off while a role requires it", async () => {
    const user = await createUser(t.prisma, org, [{ role: 'accountant', campusId: org.campuses.b }]);
    const c = new Client(t.app);
    await c.login(user.email);
    const secret = await enrol(c);
    await t.prisma.user.update({ where: { id: user.id }, data: { mfaLastStep: null } });
    const off = await c.post('/auth/mfa/disable', { password: PASSWORD, code: totpAt(secret, currentStep()) });
    expect(off.status).toBe(403);
    expect(off.body.message).toMatch(/requires two-step sign-in for Accountant/);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).mfaEnabledAt).not.toBeNull();

    // Once the organization drops the rule, the user may turn it off.
    expect((await policy([])).status).toBe(200);
    expect((await c.post('/auth/mfa/disable', { password: PASSWORD, code: totpAt(secret, currentStep()) })).status).toBe(204);
    const [entry] = await auditOf('TWO_STEP_POLICY_CHANGED', org.organizationId);
    expect(entry?.summary).toBe('Two-step sign-in no longer required for any role');
  });

  it('asks again for enrolment after an administrator resets it', async () => {
    expect((await policy([org.roles.accountant])).status).toBe(200);
    const enrolled = await t.prisma.user.findUniqueOrThrow({ where: { id: accountant.id } });
    expect(enrolled.mfaEnabledAt).not.toBeNull();
    expect((await admin.post(`/users/${accountant.id}/reset-mfa`)).status).toBe(204);
    const c = new Client(t.app);
    const res = await c.login(accountant.email);
    expect(res.status).toBe(200);
    expect(res.body.twoStepSetupRequired).toBe(true);
    expect((await c.get('/fee-vouchers', org.campuses.a)).status).toBe(403);
  });

  it('ignores holders of other roles and revoked or expired assignments', async () => {
    const teacherLogin = await new Client(t.app).login(teacher.email);
    expect(teacherLogin.body.twoStepSetupRequired).toBe(false);

    const expired = await createUser(t.prisma, org, [{ role: 'accountant', campusId: org.campuses.a, expiresAt: new Date(Date.now() - 60_000) }, { role: 'teacher', campusId: org.campuses.a }]);
    const e = new Client(t.app);
    expect((await e.login(expired.email)).body.twoStepSetupRequired).toBe(false);
    expect((await e.get('/auth/sessions')).status).toBe(200);

    const revoked = await createUser(t.prisma, org, [{ role: 'accountant', campusId: org.campuses.a }]);
    await t.prisma.userRole.updateMany({ where: { userId: revoked.id }, data: { revokedAt: new Date(), revokedById: adminId } });
    expect((await new Client(t.app).login(revoked.email)).body.twoStepSetupRequired).toBe(false);
  });

  it('applies to a custom role too, and only within its organization', async () => {
    const role = await admin.post('/roles', { name: 'Bursar', description: null, defaultScope: 'CAMPUS', dataScope: 'CAMPUS', permissions: ['fees:view'] });
    expect(role.status).toBe(201);
    const bursar = await createUser(t.prisma, org, [{ role: role.body.id as string, campusId: org.campuses.a }]);
    expect((await policy([org.roles.accountant, role.body.id as string])).status).toBe(200);
    expect((await new Client(t.app).login(bursar.email)).body.twoStepSetupRequired).toBe(true);

    // Another organization's accountants are not affected.
    const other = await createOrganization(t.prisma);
    const otherAccountant = await createUser(t.prisma, other, [{ role: 'accountant', campusId: other.campuses.a }]);
    expect((await new Client(t.app).login(otherAccountant.email)).body.twoStepSetupRequired).toBe(false);
  });
});
