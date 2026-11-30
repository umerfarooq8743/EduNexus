import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Client,
  createOrganization,
  createTestApp,
  createUser,
  loginAs,
  PASSWORD,
  tokenFromMail,
  type OrgFixture,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let org: OrgFixture;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
});
afterAll(() => t.close());

describe('login', () => {
  it('signs in with valid credentials and sets secure cookies', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = new Client(t.app);
    const res = await client.login(user.email);
    expect(res.status).toBe(200);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.startsWith('erp_session='))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    const csrf = cookies.find((c) => c.startsWith('erp_csrf='))!;
    expect(csrf).not.toMatch(/HttpOnly/i);

    const me = await client.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(user.email);
    expect(me.body.permissions).toContain('student_attendance:create');
    expect(me.body.permissions).not.toContain('payroll:view');
    expect(me.body.campuses.map((c: { id: string }) => c.id)).toEqual([org.campuses.a]);
  });

  it('stores only a hash of the session token', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = new Client(t.app);
    const res = await client.login(user.email);
    const raw = ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('erp_session='))!
      .split(';')[0]!
      .split('=')[1]!;
    const sessions = await t.prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).not.toBe(raw);
    expect(sessions[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns the same generic error for unknown email and wrong password', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const wrong = await new Client(t.app).login(user.email, 'Wrong-Password-1');
    const unknown = await new Client(t.app).login('nobody@test.local', 'Wrong-Password-1');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('locks the account after repeated failures and records login history', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    for (let i = 0; i < 5; i++) {
      expect((await new Client(t.app).login(user.email, 'Wrong-Password-1')).status).toBe(401);
    }
    // Even the correct password is refused while locked.
    const locked = await new Client(t.app).login(user.email, PASSWORD);
    expect(locked.status).toBe(429);
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    const attempts = await t.prisma.loginAttempt.findMany({ where: { userId: user.id } });
    expect(attempts.filter((a) => !a.success)).toHaveLength(6);
    expect(attempts.some((a) => a.reason === 'LOCKED_NOW')).toBe(true);
  });

  it('refuses suspended and invited users even with the right password', async () => {
    const suspended = await createUser(
      t.prisma,
      org,
      [{ role: 'teacher', campusId: org.campuses.a }],
      { status: 'SUSPENDED' },
    );
    expect((await new Client(t.app).login(suspended.email)).status).toBe(403);
    const invited = await createUser(
      t.prisma,
      org,
      [{ role: 'teacher', campusId: org.campuses.a }],
      { status: 'INVITED' },
    );
    expect((await new Client(t.app).login(invited.email)).status).toBe(403);
  });

  it('refuses users of a suspended organization', async () => {
    const other = await createOrganization(t.prisma);
    const user = await createUser(t.prisma, other, [
      { role: 'organization_admin', campusId: null },
    ]);
    const client = await loginAs(t.app, user.email);
    await t.prisma.organization.update({
      where: { id: other.organizationId },
      data: { status: 'SUSPENDED' },
    });
    expect((await client.get('/auth/me')).status).toBe(401);
    expect((await new Client(t.app).login(user.email)).status).toBe(403);
  });
});

describe('sessions', () => {
  it('logout revokes the session', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = await loginAs(t.app, user.email);
    expect((await client.post('/auth/logout')).status).toBe(204);
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('lists sessions and signs out other devices', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const laptop = await loginAs(t.app, user.email);
    const phone = await loginAs(t.app, user.email);
    const list = await laptop.get('/auth/sessions');
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const res = await laptop.post('/auth/sessions/revoke-others');
    expect(res.body.revoked).toBe(1);
    expect((await phone.get('/auth/me')).status).toBe(401);
    expect((await laptop.get('/auth/me')).status).toBe(200);
  });

  it('rejects expired sessions', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = await loginAs(t.app, user.email);
    await t.prisma.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('rejects idle sessions', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = await loginAs(t.app, user.email);
    await t.prisma.session.updateMany({
      where: { userId: user.id },
      data: { lastSeenAt: new Date(Date.now() - 3 * 3_600_000) },
    });
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('requires a CSRF token on state-changing requests', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const client = await loginAs(t.app, user.email);
    const res = await client.agent.post('/api/v1/auth/logout');
    expect(res.status).toBe(403);
    const wrong = await client.agent
      .post('/api/v1/auth/logout')
      .set('x-csrf-token', 'not-the-token');
    expect(wrong.status).toBe(403);
  });
});

describe('password flows', () => {
  it('resets a password via emailed token, single use, and signs out all sessions', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const existing = await loginAs(t.app, user.email);

    expect(
      (await new Client(t.app).post('/auth/forgot-password', { email: user.email })).status,
    ).toBe(204);
    const token = tokenFromMail(t.mail, user.email);
    const body = { token, password: 'Brand-New-Pass-9', confirmPassword: 'Brand-New-Pass-9' };
    expect((await new Client(t.app).post('/auth/reset-password', body)).status).toBe(204);
    expect((await new Client(t.app).post('/auth/reset-password', body)).status).toBe(400);

    expect((await existing.get('/auth/me')).status).toBe(401);
    expect((await new Client(t.app).login(user.email, PASSWORD)).status).toBe(401);
    expect((await new Client(t.app).login(user.email, 'Brand-New-Pass-9')).status).toBe(200);
  });

  it('does not reveal whether an email exists', async () => {
    const before = t.mail.outbox.length;
    const res = await new Client(t.app).post('/auth/forgot-password', {
      email: 'ghost@test.local',
    });
    expect(res.status).toBe(204);
    expect(t.mail.outbox.length).toBe(before);
  });

  it('rejects expired reset tokens', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    await new Client(t.app).post('/auth/forgot-password', { email: user.email });
    const token = tokenFromMail(t.mail, user.email);
    await t.prisma.userToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    const res = await new Client(t.app).post('/auth/reset-password', {
      token,
      password: 'Brand-New-Pass-9',
      confirmPassword: 'Brand-New-Pass-9',
    });
    expect(res.status).toBe(400);
  });

  it('changes password with the current password and keeps only this session', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const a = await loginAs(t.app, user.email);
    const b = await loginAs(t.app, user.email);
    const bad = await a.post('/auth/change-password', {
      currentPassword: 'nope',
      newPassword: 'Another-Pass-77',
      confirmPassword: 'Another-Pass-77',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.issues[0].path).toBe('currentPassword');
    const ok = await a.post('/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'Another-Pass-77',
      confirmPassword: 'Another-Pass-77',
    });
    expect(ok.status).toBe(204);
    expect((await a.get('/auth/me')).status).toBe(200);
    expect((await b.get('/auth/me')).status).toBe(401);
  });

  it('rejects weak passwords server-side', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    const a = await loginAs(t.app, user.email);
    const res = await a.post('/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'short',
      confirmPassword: 'short',
    });
    expect(res.status).toBe(400);
  });
});

describe('audit of authentication events', () => {
  it('records sign-in, failures and sign-out without secrets', async () => {
    const user = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    await new Client(t.app).login(user.email, 'Wrong-Password-1');
    const client = await loginAs(t.app, user.email);
    await client.post('/auth/logout');
    const logs = await t.prisma.auditLog.findMany({
      where: { actorUserId: user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.action)).toEqual(['LOGIN_FAILED', 'LOGIN', 'LOGOUT']);
    expect(JSON.stringify(logs)).not.toContain(PASSWORD);
  });
});
