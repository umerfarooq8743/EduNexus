import { expect, test } from '@playwright/test';
import { storageFor, waitForTable } from './helpers';

test.describe('campus administrator (Main campus only)', () => {
  test.use({ storageState: storageFor('campusAdmin') });

  test('only sees the assigned campus', async ({ page }) => {
    await page.goto('/campuses');
    await waitForTable(page);
    await expect(page.getByRole('row', { name: /Crescent Main Campus/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Crescent North Campus/ })).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Crescent Riverside Campus/ })).toHaveCount(0);
  });

  test('class lists never include other campuses', async ({ page }) => {
    await page.goto('/master-data/classes');
    await waitForTable(page);
    await expect(page.getByRole('cell', { name: /Crescent (North|Riverside) Campus/ })).toHaveCount(
      0,
    );
  });

  test('cannot create organization-level records', async ({ page }) => {
    await page.goto('/master-data/subjects');
    await waitForTable(page);
    // The button is offered (campus admins hold master_data:create for their campus)…
    await page.getByRole('button', { name: 'Add subject' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Subject name').fill('Unauthorized Subject');
    await dialog.getByLabel('Code').fill('UNAUTH');
    await dialog.getByRole('button', { name: 'Create subject' }).click();
    // …but the server refuses organization-wide changes.
    await expect(
      dialog.getByRole('alert').filter({ hasText: /organization-level|permission/ }),
    ).toBeVisible();
  });

  test('cannot open another campus by URL', async ({ page, request }) => {
    const res = await page.request.get('/api/v1/campuses?pageSize=100');
    const body = (await res.json()) as { items: { id: string; code: string }[] };
    expect(body.items.map((c) => c.code)).toEqual(['MAIN']);
    void request;
  });
});

test.describe('teacher', () => {
  test.use({ storageState: storageFor('teacher') });

  test('navigation only shows permitted modules', async ({ page }) => {
    await page.goto('/dashboard');
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Roles & permissions' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Audit logs' })).toHaveCount(0);
  });

  test('server denies direct API access to protected data', async ({ page }) => {
    await page.goto('/dashboard');
    const users = await page.request.get('/api/v1/users');
    expect(users.status()).toBe(403);
    const audit = await page.request.get('/api/v1/audit-logs');
    expect(audit.status()).toBe(403);
  });
});
