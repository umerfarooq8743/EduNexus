import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: every run adds its own vehicle and route, and ends the seat it creates.
test('transport: vehicle → route → seat → end', async ({ browser }) => {
  const page = await browser.newPage({ storageState: storageFor('transportManager') });
  const plate = unique('LE ');
  const route = unique('Route ');
  const dialog = page.getByRole('dialog');
  await page.goto('/transport');
  await page.getByRole('tab', { name: 'Vehicles' }).click();
  await page.getByRole('button', { name: 'Add vehicle' }).click();
  await dialog.getByLabel('Registration number').fill(plate);
  await dialog.getByLabel('Seats').fill('20');
  await dialog.getByLabel('Driver name').fill('Aslam Driver');
  await dialog.getByLabel('Driver phone').fill('0300-1234567');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page, 'Vehicle added')).toBeVisible();

  await page.getByRole('tab', { name: 'Routes' }).click();
  await page.getByRole('button', { name: 'Add route' }).click();
  await dialog.getByLabel('Route name').fill(route);
  await expect(dialog.getByLabel('Vehicle').locator('option', { hasText: plate })).toBeAttached();
  await dialog.getByLabel('Vehicle').selectOption({ label: `${plate} · 20 seats` });
  await dialog.getByLabel('Stop 1', { exact: true }).fill('Mall Road');
  await dialog.getByLabel('Fare').fill('2500');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page, 'Route added')).toBeVisible();

  await page.getByRole('tab', { name: 'Students' }).click();
  await page.getByRole('button', { name: 'Give a seat' }).click();
  await dialog.getByLabel('Route').selectOption({ label: `${route} (20 free)` });
  await dialog.getByLabel('Stop').selectOption({ index: 1 });
  await expect(dialog.getByLabel('Monthly fare')).toHaveValue('2500');
  await dialog.getByLabel('Student', { exact: true }).fill('ali');
  await dialog.getByRole('listbox', { name: 'Matching students' }).getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Save seat' }).click();
  await expect(toast(page, 'Seat saved')).toBeVisible();

  await page.getByLabel('Route filter').selectOption({ label: route });
  await waitForTable(page);
  const row = page.getByRole('row').filter({ hasText: route });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'End' }).click();
  await dialog.getByRole('button', { name: 'End seat' }).click();
  await expect(toast(page, 'Seat ended')).toBeVisible();

  await page.getByRole('tab', { name: 'Routes' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: `Download students of ${route}` }).click();
  expect((await download).suggestedFilename()).toMatch(/^route-.*\.csv$/);
  await page.close();
});
