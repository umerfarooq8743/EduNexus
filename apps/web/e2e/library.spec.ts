import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: every run adds its own book.
test('library: add a book, issue it to a student, and take it back as lost', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('librarian') });
  const title = unique('Atlas ');
  const number = unique('E2E-');
  await page.goto('/library');
  await page.getByRole('tab', { name: 'Books' }).click();
  await waitForTable(page);
  await page.getByRole('button', { name: 'Add book' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Author').fill('Test Author');
  await dialog.getByLabel('Price').fill('800');
  await dialog.getByLabel('Copies').fill('0');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page, 'Book added')).toBeVisible();
  await page.getByPlaceholder(/Title, author/).fill(title);
  await page.getByRole('row').filter({ hasText: title }).click();
  await dialog.getByRole('button', { name: 'Add copies' }).click();
  await page.getByLabel('Existing number (optional)').fill(number);
  await page.getByRole('dialog', { name: 'Add copies' }).getByRole('button', { name: 'Save' }).click();
  await expect(toast(page, 'Copies added')).toBeVisible();
  await expect(page.getByRole('dialog', { name: title }).getByText(number)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Issue and return' }).click();
  await page.getByRole('button', { name: 'Issue book' }).click();
  await dialog.getByLabel('Copy number').fill(number.toLowerCase());
  await dialog.getByLabel('Borrower', { exact: true }).fill('ali');
  await dialog.getByRole('listbox', { name: 'Matching students' }).getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Issue book' }).click();
  await expect(toast(page, 'Book issued')).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: number });
  await row.getByRole('button', { name: 'Return' }).click();
  await dialog.getByLabel('The book is lost').click();
  await expect(dialog.getByLabel('Replacement charge')).toHaveValue('800');
  await dialog.getByRole('button', { name: 'Record as lost' }).click();
  await expect(toast(page, 'Book recorded as lost')).toBeVisible();

  await page.getByLabel('Show').selectOption('FINES');
  await row.getByRole('button', { name: 'Fine' }).click();
  await dialog.getByRole('button', { name: 'Record payment' }).click();
  await expect(toast(page, 'Fine paid')).toBeVisible();
  await page.getByLabel('Show').selectOption('RETURNED');
  await page.getByPlaceholder(/copy number or borrower/).fill(number);
  await expect(row.getByText('Lost', { exact: true })).toBeVisible();
  await expect(row.getByText(/800.* paid/)).toBeVisible();
  await page.close();
});
