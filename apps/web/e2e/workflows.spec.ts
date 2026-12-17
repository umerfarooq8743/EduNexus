import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test.describe.serial('workflows: build a chain → submit → approve', () => {
  const workflow = unique('E2E event request ');
  const title = unique('Lab microscopes ');

  test('an organization admin builds, then retires, a workflow', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
    await page.goto('/workflows');
    await waitForTable(page);
    await expect(page.getByText('Purchase request').first()).toBeVisible();

    await page.getByRole('button', { name: 'New workflow' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill(workflow);
    await dialog.getByLabel('Step 1 name').fill('Vice principal review');
    await dialog.getByLabel('Approved by').selectOption({ label: 'Vice Principal' });
    await dialog.getByRole('button', { name: 'Create workflow' }).click();
    await expect(toast(page, `Workflow “${workflow}” created`)).toBeVisible();

    await page.getByPlaceholder('Search workflows…').fill(workflow);
    await page.getByRole('cell', { name: new RegExp(workflow) }).click();
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(workflow);
    await dialog.getByLabel('Accepting new requests').click();
    await dialog.getByRole('button', { name: 'Save workflow' }).click();
    await expect(toast(page, 'Workflow saved')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: workflow }).getByText('Inactive')).toBeVisible();
    await page.close();
  });

  test('a teacher submits a purchase request', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto('/approvals');
    await page.getByRole('button', { name: 'New request' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Type').selectOption({ label: 'Purchase request' });
    await expect(dialog.getByLabel('Type').locator('option', { hasText: workflow })).toHaveCount(0); // retired
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByLabel('Amount').fill('12000');
    await expect(dialog.getByText(/Goes to: Principal review \(Principal\)$/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Submit request' }).click();
    await expect(toast(page, /Request AR-\d{4}-\d{4} submitted/)).toBeVisible();
    await page.waitForURL(/\/approvals\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title, { timeout: 60_000 });
    await expect(page.getByText('Waiting for Principal review (Principal).')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await page.close();
  });

  test('the principal approves it from their inbox', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('principal') });
    await page.goto('/approvals');
    await waitForTable(page);
    await page.getByRole('cell', { name: new RegExp(title) }).click();
    await page.waitForURL(/\/approvals\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(toast(page, /Request AR-\d{4}-\d{4} approved/)).toBeVisible();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
    await page.close();

    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    await teacher.goto('/approvals');
    await waitForTable(teacher);
    await expect(teacher.getByRole('row').filter({ hasText: title }).getByText('Approved')).toBeVisible();
    await teacher.close();
  });
});
