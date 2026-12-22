import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable against the same database: the expense is reversed at the end, so the books return to where they were.
test.describe.serial('expenses: request → approval by someone else → payment → reversal', () => {
  const payee = unique('Supplier ');
  const rowOf = (page: Page) => page.getByRole('row').filter({ hasText: payee });
  const open = async (page: Page) => {
    await page.goto('/finance/expenses');
    await waitForTable(page);
    await page.getByPlaceholder('Payee, description or number…').fill(payee);
  };

  test('an accountant submits an expense and cannot approve it', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('accountant') });
    await page.goto('/finance/expenses');
    await waitForTable(page);
    await page.getByRole('button', { name: 'New expense' }).click();
    const dialog = page.getByRole('dialog');
    const account = dialog.getByLabel('Expense account');
    await expect(account.locator('option', { hasText: 'General expenses' })).toBeAttached();
    await account.selectOption({ label: '5900 · General expenses' });
    await dialog.getByLabel('Paid to').fill(payee);
    await dialog.getByLabel('Amount').fill('1250.50');
    await dialog.getByLabel('Description').fill('Whiteboard markers');
    await dialog.getByRole('button', { name: 'Submit expense' }).click();
    await expect(toast(page, /Expense EXP-\d{4}-\d+ submitted/)).toBeVisible();
    await expect(rowOf(page)).toContainText('Awaiting approval');
    await expect(rowOf(page).getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expect(rowOf(page).getByRole('button', { name: 'Withdraw' })).toBeVisible();
    await page.close();
  });

  test('a finance manager approves, pays and reverses it', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('financeManager') });
    await open(page);
    await rowOf(page).getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(rowOf(page)).toContainText('Approved, to pay');
    await rowOf(page).getByRole('button', { name: 'Pay' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Pay' }).click();
    await expect(rowOf(page)).toContainText('Cash');

    await page.goto('/finance?tab=profit-loss');
    await expect(page.getByRole('row').filter({ hasText: 'General expenses' })).toBeVisible();
    await page.goto('/finance?tab=balance-sheet');
    await expect(page.getByText('Balanced', { exact: true })).toBeVisible();

    await open(page);
    await rowOf(page).getByRole('button', { name: 'Reverse' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Reverse' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('Test expense, entered by mistake');
    await dialog.getByRole('button', { name: 'Reverse' }).click();
    await expect(rowOf(page)).toContainText('Reversed');
    await page.close();
  });

  test('teachers cannot see expenses or refunds', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto('/dashboard');
    expect((await page.request.get('/api/v1/expenses')).status()).toBe(403);
    expect((await page.request.get('/api/v1/fee-refunds')).status()).toBe(403);
    await page.close();
  });
});
