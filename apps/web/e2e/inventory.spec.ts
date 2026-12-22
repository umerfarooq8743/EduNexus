import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: every run adds its own supplier, item and order.
test('inventory: item → purchase approved by someone else → received → billed → issued', async ({ browser }) => {
  const store = await browser.newPage({ storageState: storageFor('inventoryManager') });
  const item = unique('Marker ');
  const supplier = unique('Supplier ');
  const dialog = store.getByRole('dialog');
  await store.goto('/inventory');
  await store.getByRole('button', { name: 'Add item' }).click();
  await dialog.getByLabel('Name').fill(item);
  await dialog.getByLabel('Code').fill(unique('M'));
  await dialog.getByLabel('Unit').fill('box');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(store, 'Item added')).toBeVisible();
  await store.getByRole('tab', { name: 'Suppliers' }).click();
  await store.getByRole('button', { name: 'Add supplier' }).click();
  await dialog.getByLabel('Name').fill(supplier);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(store, 'Supplier added')).toBeVisible();

  await store.getByRole('tab', { name: 'Purchases' }).click();
  await store.getByRole('button', { name: 'Request purchase' }).click();
  await dialog.getByLabel('Supplier').selectOption({ label: supplier });
  await dialog.getByLabel('Item 1', { exact: true }).selectOption({ label: `${item} (box)` });
  await dialog.getByLabel('Quantity').fill('10');
  await dialog.getByLabel('Price each').fill('150');
  await expect(dialog.getByText(/Total .*1,500/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Request purchase' }).click();
  await expect(toast(store, 'Purchase requested')).toBeVisible();
  await store.getByRole('row').filter({ hasText: supplier }).click();
  await expect(dialog.getByText('Awaiting approval')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  const admin = await browser.newPage({ storageState: storageFor('orgAdmin') });
  await admin.goto('/inventory');
  await admin.getByRole('tab', { name: 'Purchases' }).click();
  await admin.getByRole('row').filter({ hasText: supplier }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(toast(admin, 'Purchase approved')).toBeVisible();
  await admin.close();

  await store.reload();
  await store.getByRole('tab', { name: 'Purchases' }).click();
  await store.getByRole('row').filter({ hasText: supplier }).click();
  await dialog.getByRole('button', { name: 'Receive goods' }).click();
  await store.getByRole('dialog', { name: 'Receive goods' }).getByRole('button', { name: 'Put into stock' }).click();
  await expect(toast(store, 'Goods received')).toBeVisible();
  await dialog.getByRole('button', { name: 'Send bill' }).click();
  const bill = store.getByRole('dialog', { name: 'Send the supplier’s bill' });
  await bill.getByLabel('Expense account').selectOption({ index: 1 });
  await bill.getByLabel('Bill number').fill('INV-1');
  await bill.getByRole('button', { name: 'Send for approval' }).click();
  await expect(toast(store, 'Bill sent for approval')).toBeVisible();
  await expect(dialog.getByText(/Billed as EXP-/)).toBeVisible();
  await store.keyboard.press('Escape');

  await store.getByRole('tab', { name: 'Stock' }).click();
  await store.getByRole('button', { name: `Move ${item}` }).click();
  await dialog.getByLabel('Quantity').fill('3');
  await dialog.getByLabel('Issued to').fill('Grade 5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toast(store, 'Stock issued')).toBeVisible();
  await store.getByRole('button', { name: item, exact: true }).click();
  await expect(dialog.getByText('7 left')).toBeVisible();
  await store.close();
});
