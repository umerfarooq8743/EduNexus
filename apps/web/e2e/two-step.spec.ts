import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { login, PASSWORD, storageFor } from './helpers';

const EMAIL = 'admissions@crescent.demo';

/** RFC 6238, written out here so the test doesn't share code with the server. */
function totp(secret: string, step: number) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(step, 4);
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const step = () => Math.floor(Date.now() / 30_000);

test('two-step sign-in: turn on, sign in with a recovery code, turn off', async ({ page }) => {
  await login(page, EMAIL);
  await expect(page).toHaveURL(/\/dashboard/);
  const status = (await (await page.request.get('/api/v1/auth/mfa')).json()) as { available: boolean };
  test.skip(!status.available, 'MFA_ENCRYPTION_KEY is not set for the API');
  await page.goto('/account');
  await page.getByRole('button', { name: 'Turn on' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByAltText(/QR code/)).toBeVisible();
  const secret = (await dialog.locator('.select-all').innerText()).replace(/\s/g, '');
  await dialog.getByLabel('Code from the app').fill(totp(secret, step()));
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  await expect(dialog.getByText('Save your recovery codes')).toBeVisible();
  const codes = (await dialog.locator('pre').innerText()).split('\n');
  expect(codes).toHaveLength(10);
  await dialog.getByRole('button', { name: 'I have saved them' }).click();
  await expect(page.getByText('10 recovery codes left')).toBeVisible();

  await page.context().clearCookies();
  await login(page, EMAIL);
  const code = page.getByLabel('Sign-in code');
  await expect(code).toBeVisible();
  await code.fill('000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/This code is not right/)).toBeVisible();
  await code.fill(codes[0]!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  await page.goto('/account');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByLabel('App or recovery code').fill(codes[1]!);
  await dialog.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Two-step sign-in is off')).toBeVisible();
});

test('the search box finds students by name', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Search and run commands' }).click();
  await page.getByPlaceholder(/Type a page/).fill('ali');
  const students = page.getByRole('group', { name: 'Students' }).getByRole('option').filter({ hasText: /-\d{4}-/ });
  await students.first().click();
  await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/);
  await page.close();
});
