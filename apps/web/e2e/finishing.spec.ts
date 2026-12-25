import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test('library books are imported from a CSV file, and bad rows are explained', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('librarian') });
  const title = unique('Imported ');
  const file = (text: string) => ({ name: 'books.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await page.goto('/library');
  await page.getByRole('tab', { name: 'Books' }).click();
  await waitForTable(page);
  await page.getByRole('button', { name: 'Import books' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('CSV file').setInputFiles(file(`Title,Author,ISBN,Copies\n${title},Someone,123,1`));
  await expect(dialog.getByText(/Row 2: .*ISBN/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await dialog.getByLabel('CSV file').setInputFiles(file(`Title,Author,Copies\n${title},Someone,2`));
  await expect(dialog.getByText('1 new book with 2 copies.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import 1 book' }).click();
  await expect(toast(page, 'Books imported')).toBeVisible();
  await page.getByPlaceholder(/Title, author/).fill(title);
  await expect(page.getByRole('row').filter({ hasText: title })).toContainText('2 of 2');
  await page.close();
});

test('a report is downloaded for Excel and emailed on a schedule', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
  const name = unique('E2E scheduled ');
  await page.goto('/reports');
  await page.getByLabel('Data').selectOption({ label: 'Students' });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Excel' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^students-.*\.xlsx$/);
  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Save report' }).click();
  await page.getByRole('button', { name: `Email ${name} on a schedule` }).click();
  await dialog.getByLabel('How often').selectOption({ label: 'Every month' });
  await dialog.getByLabel('Day of the month').selectOption('5');
  await dialog.getByRole('button', { name: 'Save schedule' }).click();
  await expect(toast(page, 'Schedule saved')).toBeVisible();
  await page.getByRole('button', { name: `Email ${name} on a schedule` }).click();
  await expect(dialog.getByLabel('Day of the month')).toHaveValue('5');
  await dialog.getByRole('button', { name: 'Stop emailing' }).click();
  await expect(toast(page, 'Schedule removed')).toBeVisible();
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  await dialog.getByRole('button', { name: 'Delete report' }).click();
  await expect(toast(page, `Report “${name}” deleted`)).toBeVisible();
  await page.close();
});

// An old date with nothing posted before it, so other tests are not affected.
test('the books are closed and reopened by someone responsible for every campus', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
  await page.goto('/finance?tab=closing');
  await page.getByRole('button', { name: 'Close the books' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Close the books' })).toBeDisabled();
  await dialog.getByLabel('Close through').fill('2015-12-31');
  await expect(dialog.getByText('Surplus moved to equity')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close the books' }).click();
  await expect(toast(page, 'Books closed')).toBeVisible();
  await expect(page.getByText(/The books are closed through/)).toBeVisible();
  await page.getByRole('button', { name: 'Reopen' }).click();
  await dialog.getByLabel('Reason').fill('Automatic test closing');
  await dialog.getByRole('button', { name: 'Reopen' }).click();
  await expect(toast(page, 'Books reopened')).toBeVisible();
  await expect(page.getByText('The books have not been closed yet.')).toBeVisible();
  await page.close();

  const accountant = await browser.newPage({ storageState: storageFor('accountant') });
  await accountant.goto('/finance?tab=closing');
  await expect(accountant.getByText('The books have not been closed yet.')).toBeVisible();
  await expect(accountant.getByRole('button', { name: 'Close the books' })).toHaveCount(0);
  await accountant.close();
});
