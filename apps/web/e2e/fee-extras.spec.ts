import { expect, test } from '@playwright/test';
import { storageFor, waitForTable } from './helpers';

// Read-only checks so the spec can run repeatedly against the same database:
// reminders are only previewed (dry run), and no payment link is created.
test.describe('fees: reminders and online payments', () => {
  test('an accountant previews overdue fee reminders', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('accountant') });
    await page.goto('/fees/vouchers');
    await waitForTable(page);
    await page.getByRole('button', { name: 'Send reminders' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Which vouchers').selectOption('DUE_SOON');
    await dialog.getByLabel('Due within (days)').fill('7');
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.getByText(/will be reminded|No reminders to send/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.close();
  });

  test('a voucher shows whether online payments are set up', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('accountant') });
    await page.goto('/fees/vouchers');
    await waitForTable(page);
    await page.locator('tbody tr').first().click();
    await expect(page.getByText('Online payment', { exact: true })).toBeVisible();
    await expect(page.getByText(/Online payments aren.t set up|Create a link and send it|Created .* by /).first()).toBeVisible();
    await page.close();
  });

  test('the payment return page is public and records nothing', async ({ page }) => {
    await page.goto('/payment-complete?status=cancelled');
    await expect(page.getByRole('heading', { name: 'Payment not completed' })).toBeVisible();
  });
});
