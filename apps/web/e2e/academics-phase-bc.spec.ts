import { expect, test } from '@playwright/test';
import { storageFor, unique } from './helpers';

// Phase B/C: period attendance, co-scholastic areas and report-card PDFs.

test('the attendance page has a By period mode with the section’s periods', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('teacher') });
  await page.goto('/attendance?tab=period');
  await expect(page.getByRole('tab', { name: 'By period' })).toHaveAttribute('data-state', 'active');
  await expect(page.getByLabel('Section')).toBeVisible();
  await page.close();
});

test('an organization admin adds a co-scholastic area with its own grade scale', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
  const name = unique('Conduct ');
  await page.goto('/co-scholastic');
  await page.getByRole('button', { name: 'Add area' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText('Outstanding');
  await page.close();
});

test('a plain teacher can print report cards but sees no PDF download', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('teacher') });
  await page.goto('/term-results');
  const first = page.getByRole('link').filter({ hasText: /result/i }).first();
  test.skip(!(await first.count()), 'No term result in the demo data');
  await first.click();
  const cards = page.getByRole('link', { name: 'Report card' }).first();
  test.skip(!(await cards.count()), 'Term result not published');
  await cards.click();
  await expect(page.getByRole('button', { name: /Print/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Download PDF/ })).toHaveCount(0);
  await page.close();
});
