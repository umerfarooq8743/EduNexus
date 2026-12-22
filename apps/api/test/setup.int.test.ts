import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from '../src/database/setup.js';
import { Client, createOrganization, createTestApp, createUser, unique, type TestApp } from './helpers.js';

let t: TestApp;
const email = `${unique('owner').toLowerCase()}@school.test`;
const PASSWORD = 'First-Admin-2026';

beforeAll(async () => {
  t = await createTestApp();
  // Other test files share this database; set their administrators aside.
  await t.prisma.user.updateMany({ where: { isPlatformAdmin: true }, data: { status: 'SUSPENDED' } });
});
afterAll(() => t.close());

describe('production setup', () => {
  it('creates the first administrator with a one-time link', async () => {
    expect((await setup(t.prisma, undefined, 'https://erp.test')).link).toBeNull();
    const first = await setup(t.prisma, email, 'https://erp.test/');
    expect(first.link).toMatch(/^https:\/\/erp\.test\/accept-invitation\?token=/);
    const second = await setup(t.prisma, email, 'https://erp.test');
    const accept = (link: string | null) => new Client(t.app).post('/auth/accept-invitation', { token: link!.split('token=')[1], password: PASSWORD, confirmPassword: PASSWORD });
    expect((await accept(first.link)).status).toBe(400); // replaced by the second link
    expect((await accept(second.link)).status).toBe(204);
    const admin = new Client(t.app);
    expect((await admin.login(email, PASSWORD)).status).toBe(200);
    expect((await admin.get('/auth/me')).body.user.isPlatformAdmin).toBe(true);
  });

  it('does nothing more once an administrator is active, and never takes over an account', async () => {
    expect((await setup(t.prisma, `other-${email}`, 'https://erp.test')).link).toBeNull();
    await t.prisma.user.update({ where: { email }, data: { status: 'SUSPENDED' } });
    const org = await createOrganization(t.prisma);
    const teacher = await createUser(t.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    await expect(setup(t.prisma, teacher.email, 'https://erp.test')).rejects.toThrow(/another account/);
  });
});
