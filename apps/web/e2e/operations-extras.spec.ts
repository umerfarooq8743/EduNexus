import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Written for the asset depreciation, barcode label and tracking screens. Repeatable: every run adds its own records.
test('inventory: asset with a useful life shows its book value, schedule and a label', async ({ browser }) => {
  const store = await browser.newPage({ storageState: storageFor('inventoryManager') });
  const name = unique('Laptop ');
  const tag = unique('E2E').toUpperCase().slice(0, 20);
  const dialog = store.getByRole('dialog');
  await store.goto('/inventory');
  await store.getByRole('tab', { name: 'Assets' }).click();
  await store.getByRole('button', { name: 'Add asset' }).click();
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Tag (created if empty)').fill(tag);
  await dialog.getByLabel('Cost (optional)').fill('120000');
  await dialog.getByLabel('Bought on (optional)').fill('2025-01-15');
  await dialog.getByLabel('Useful life (optional)').fill('3');
  await dialog.getByLabel('Salvage value (optional)').fill('12000');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(store, 'Asset added')).toBeVisible();

  // A scanner types the tag and presses Enter.
  await store.getByLabel('Find by tag').fill(tag.toLowerCase());
  await store.getByLabel('Find by tag').press('Enter');
  await expect(dialog.getByText('Book value today')).toBeVisible();
  await expect(dialog.getByRole('cell', { name: '2025' })).toBeVisible();
  await store.keyboard.press('Escape');

  await store.getByLabel(`Label for ${tag}`).click();
  await store.getByRole('link', { name: 'Print 1 label' }).click();
  await expect(store.getByRole('img', { name: `Barcode ${tag}` })).toBeVisible();

  await store.goto('/inventory');
  await store.getByRole('tab', { name: 'Depreciation' }).click();
  await expect(store.getByText(name)).toBeVisible();
});

test('transport: register a tracking device and see the token once', async ({ browser }) => {
  const manager = await browser.newPage({ storageState: storageFor('transportManager') });
  await manager.goto('/transport');
  await manager.getByRole('tab', { name: 'Vehicles' }).click();
  await manager.getByRole('button', { name: /^Tracking of / }).first().click();
  const dialog = manager.getByRole('dialog');
  await dialog.getByLabel('New device name').fill(unique('GPS '));
  await dialog.getByRole('button', { name: 'Add device' }).click();
  await expect(dialog.getByLabel('Device token')).toHaveValue(/^vt_/);
  await expect(dialog.getByText('It is shown only once')).toBeVisible();
});
