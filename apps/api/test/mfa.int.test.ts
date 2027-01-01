import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpAt } from '../src/modules/auth/totp.js';
import { Client, createOrganization, createTestApp, createUser, loginAs, PASSWORD, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let email = '';
let userId = '';
let secret = '';
let codes: string[] = [];
let phone: Client; // the signed-in device that sets it up

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const u = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
  ({ email, id: userId } = u);
  phone = await loginAs(t.app, email);
});
afterAll(() => t.close());

const signIn = async (code?: string) => {
  const c = new Client(t.app);
  return { c, res: await c.login(email, PASSWORD, code) };
};
/** Codes work once, so tests move to a fresh time step by forgetting the last one used. */
const freshCode = async () => {
  await t.prisma.user.update({ where: { id: userId }, data: { mfaLastStep: null } });
  return totpAt(secret, currentStep());
};

describe('two-step sign-in', () => {
  it('is turned on only with the password and a right code, and signs other devices out', async () => {
    expect((await phone.get('/auth/mfa')).body).toEqual({ available: true, enabledAt: null, recoveryCodesLeft: 0, required: false, requiredBy: [] });
    expect((await phone.post('/auth/mfa/setup', { password: 'wrong' })).status).toBe(400);
    const setup = await phone.post('/auth/mfa/setup', { password: PASSWORD });
    expect(setup.body.uri).toMatch(/^otpauth:\/\/totp\/EduNexus:/);
    secret = setup.body.secret;
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: userId } })).mfaSecret).not.toContain(secret);
    // Not on yet: the password alone still works.
    const other = await signIn();
    expect(other.res.status).toBe(200);
    expect((await phone.post('/auth/mfa/enable', { code: '000000' })).status).toBe(400);
    const on = await phone.post('/auth/mfa/enable', { code: totpAt(secret, currentStep()) });
    codes = on.body.recoveryCodes;
    expect(new Set(codes).size).toBe(10);
    expect((await other.c.get('/auth/me')).status).toBe(401);
    expect((await phone.get('/auth/me')).status).toBe(200);
    expect((await phone.post('/auth/mfa/setup', { password: PASSWORD })).status).toBe(409);
  });

  it('asks for a code only after the right password', async () => {
    const wrong = await new Client(t.app).login(email, 'wrong');
    expect(wrong.body.issues).toBeUndefined();
    const { res } = await signIn();
    expect(res.status).toBe(401);
    expect(res.body.issues).toEqual([{ path: 'code', message: 'Enter the code from your authenticator app.' }]);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('accepts each code once, even at the same moment', async () => {
    const code = await freshCode();
    const both = await Promise.all([signIn(code), signIn(code)]);
    expect(both.map((b) => b.res.status).sort()).toEqual([200, 401]);
    expect((await signIn(code)).res.status).toBe(401);
  });

  it('accepts a recovery code once, however it is typed', async () => {
    const typed = codes[0]!.toLowerCase().replace(/(.{4})(?=.)/g, '$1-');
    const { c, res } = await signIn(typed);
    expect(res.status).toBe(200);
    expect((await c.get('/auth/mfa')).body.recoveryCodesLeft).toBe(9);
    expect((await signIn(typed)).res.status).toBe(401);
  });

  it('locks the account after repeated wrong codes', async () => {
    await t.prisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0 } });
    for (let i = 0; i < 5; i++) expect((await signIn('AAAAAAAAAAAAAAAA')).res.status).toBe(401);
    expect((await signIn(await freshCode())).res.status).toBe(429);
    await t.prisma.user.update({ where: { id: userId }, data: { lockedUntil: null } });
  });

  it('is turned off with the password and a code', async () => {
    const code = await freshCode();
    expect((await phone.post('/auth/mfa/disable', { password: 'wrong', code })).status).toBe(400);
    expect((await phone.post('/auth/mfa/disable', { password: PASSWORD, code: codes[0] })).status).toBe(400);
    expect((await phone.post('/auth/mfa/disable', { password: PASSWORD, code })).status).toBe(204);
    expect((await signIn()).res.status).toBe(200);
    expect(await t.prisma.mfaRecoveryCode.count({ where: { userId } })).toBe(0);
  });

  it('can be reset by an administrator, not by a colleague or oneself', async () => {
    secret = (await phone.post('/auth/mfa/setup', { password: PASSWORD })).body.secret;
    await phone.post('/auth/mfa/enable', { code: totpAt(secret, currentStep()) });
    const admin = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'organization_admin', campusId: null }])).email);
    const otherCampus = await loginAs(t.app, (await createUser(t.prisma, org, [{ role: 'campus_administrator', campusId: org.campuses.b }])).email);
    expect((await phone.post(`/users/${userId}/reset-mfa`)).status).toBe(403);
    expect([403, 404]).toContain((await otherCampus.post(`/users/${userId}/reset-mfa`)).status);
    expect((await admin.post(`/users/${userId}/reset-mfa`)).status).toBe(204);
    expect((await phone.get('/auth/me')).status).toBe(401);
    expect((await signIn()).res.status).toBe(200);
    const actions = await t.prisma.auditLog.findMany({ where: { entityId: userId, action: { in: ['MFA_ENABLED', 'MFA_DISABLED'] } }, orderBy: { createdAt: 'asc' } });
    expect(actions.map((a) => a.action)).toEqual(['MFA_ENABLED', 'MFA_DISABLED', 'MFA_ENABLED', 'MFA_DISABLED']);
  });
});
