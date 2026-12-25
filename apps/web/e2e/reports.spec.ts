import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test.describe.serial('reports: build → run → export → share', () => {
  const name = unique('E2E section list ');

  test('a campus admin builds, exports and shares a students report', async ({ browser }) => {
    test.setTimeout(150_000);
    const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await page.goto('/reports');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reports', { timeout: 60_000 });
    await page.getByLabel('Data').selectOption({ label: 'Students' });
    await page.getByLabel('Status (optional)').selectOption({ label: 'Active' });
    await page.getByLabel('Sort by').selectOption({ label: 'Name' });
    await page.getByRole('button', { name: 'Run report' }).click();
    await expect(page.getByRole('columnheader', { name: 'Admission no.' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/^\d+ rows$/)).toBeVisible();
    // Labels, never internal codes.
    await expect(page.getByRole('cell', { name: 'ACTIVE', exact: true })).toHaveCount(0);

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^students-\d{4}-\d{2}-\d{2}\.csv$/);
    await expect(toast(page, 'CSV file downloaded')).toBeVisible();

    await page.getByRole('button', { name: 'Save' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Share with colleagues').click();
    await dialog.getByRole('button', { name: 'Save report' }).click();
    await expect(toast(page, `Report “${name}” saved`)).toBeVisible();
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
    await page.close();
  });

  test('a colleague runs the shared report; the owner deletes it', async ({ browser }) => {
    test.setTimeout(150_000);
    const accountant = await browser.newPage({ storageState: storageFor('accountant') });
    await accountant.goto('/reports');
    await accountant.getByRole('button', { name: new RegExp(`^${name}`) }).click({ timeout: 60_000 });
    await expect(accountant.getByRole('columnheader', { name: 'Admission no.' })).toBeVisible({ timeout: 60_000 });
    // The accountant can't report on staff.
    await expect(accountant.getByLabel('Data').locator('option', { hasText: 'Employees' })).toHaveCount(0);
    await accountant.close();

    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    expect((await teacher.request.get('/api/v1/reports/datasets')).status()).toBe(403);
    await teacher.goto('/dashboard');
    await expect(teacher.getByRole('link', { name: 'Reports', exact: true })).toHaveCount(0);
    await teacher.close();

    const owner = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await owner.goto('/reports');
    await owner.getByRole('button', { name: `Delete ${name}` }).click({ timeout: 60_000 });
    await owner.getByRole('dialog').getByRole('button', { name: 'Delete report' }).click();
    await expect(toast(owner, `Report “${name}” deleted`)).toBeVisible();
    await owner.close();
  });
});
