import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { CSRF_COOKIE, CSRF_HEADER } from '@school/shared';
import { login, PASSWORD, storageFor, unique } from './helpers';

/** A demo account no other spec signs in with. Its roles, the rule and its two-step state are restored afterwards. */
const EMAIL = 'reception@crescent.demo';

function totp(secret: string, step: number) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(step, 4);
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Calls the API from inside the signed-in page (cookies + CSRF header), for setup and clean-up only. */
async function apiCall<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  return page.evaluate(
    async ({ method, path, body, cookie, header }) => {
      const csrf = document.cookie.split('; ').find((c) => c.startsWith(`${cookie}=`))?.split('=')[1];
      const res = await fetch(`/api/v1${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(csrf ? { [header]: decodeURIComponent(csrf) } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
    { method, path, body, cookie: CSRF_COOKIE, header: CSRF_HEADER },
  );
}

interface Assignment { roleId: string; campusId: string | null; expiresAt: string | null }

test('a role that requires two-step sign-in makes its holder enrol at the next sign-in', async ({ browser }) => {
  const admin = await browser.newPage({ storageState: storageFor('orgAdmin') });
  await admin.goto('/settings/organization');
  const policy = await apiCall<{ available: boolean; roles: { id: string; required: boolean }[] }>(admin, 'GET', '/organization/two-step');
  test.skip(!policy.json.available, 'MFA_ENCRYPTION_KEY is not set for the API');
  const originalRule = policy.json.roles.filter((r) => r.required).map((r) => r.id);

  const roleName = `Two-step desk ${unique('R')}`;
  const role = await apiCall<{ id: string }>(admin, 'POST', '/roles', { name: roleName, permissions: ['students:view'] });
  expect(role.status).toBe(201);
  const found = await apiCall<{ items: { id: string; email: string }[] }>(admin, 'GET', `/users?search=${encodeURIComponent(EMAIL)}`);
  const userId = found.json.items.find((u) => u.email === EMAIL)!.id;
  const user = await apiCall<{ roles: Assignment[]; campuses?: unknown }>(admin, 'GET', `/users/${userId}`);
  const originalRoles = user.json.roles.map(({ roleId, campusId, expiresAt }) => ({ roleId, campusId, expiresAt }));
  const campusId = originalRoles[0]?.campusId ?? null;

  const page = await browser.newPage();
  try {
    expect((await apiCall(admin, 'PUT', `/users/${userId}/roles`, { roleAssignments: [...originalRoles, { roleId: role.json.id, campusId, expiresAt: null }] })).status).toBe(200);

    // The administrator turns the rule on in the settings page.
    await admin.reload();
    await admin.getByLabel(roleName).check();
    await admin.getByRole('button', { name: 'Save rule' }).click();
    await expect(admin.getByText('Two-step sign-in rule saved')).toBeVisible();

    await login(page, EMAIL);
    await expect(page).toHaveURL(/\/two-step-setup$/, { timeout: 60_000 });
    await expect(page.getByText(`Your organization requires it for`)).toContainText(roleName);
    // Nothing else is reachable until it's on.
    expect((await page.request.get('/api/v1/students')).status()).toBe(403);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/two-step-setup$/);

    await page.getByLabel('Your password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByAltText(/QR code/)).toBeVisible();
    const secret = (await page.locator('.select-all').innerText()).replace(/\s/g, '');
    await page.getByLabel('Code from the app').fill(totp(secret, Math.floor(Date.now() / 30_000)));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByText('Save your recovery codes')).toBeVisible();
    expect((await page.locator('pre').innerText()).split('\n')).toHaveLength(10);
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Good');
    expect((await page.request.get('/api/v1/auth/mfa')).ok()).toBe(true);

    // It can't be turned off while required.
    await page.goto('/account');
    await expect(page.getByText(/so it can't be turned off/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off' })).toHaveCount(0);
  } finally {
    // Leave the shared development database as it was.
    await apiCall(admin, 'PUT', '/organization/two-step', { roleIds: originalRule });
    await apiCall(admin, 'PUT', `/users/${userId}/roles`, { roleAssignments: originalRoles });
    await apiCall(admin, 'POST', `/users/${userId}/reset-mfa`);
    await page.close();
    await admin.close();
  }
});
