import { expect, test } from '@playwright/test';
import { storageFor } from './helpers';

test.use({ storageState: storageFor('orgAdmin') });

test('mobile layout uses a navigation drawer instead of the sidebar', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  // Charts must fit the phone: no sideways scrolling (a grid track sized to the chart once made it 904px wide).
  await expect(page.locator('.recharts-wrapper').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('link', { name: 'Campuses' }).click();
  await expect(page).toHaveURL(/\/campuses/);
  await expect(page.getByRole('heading', { name: 'Campuses' })).toBeVisible();
});

test('tables remain usable on small screens', async ({ page }) => {
  await page.goto('/master-data/subjects');
  await expect(page.getByPlaceholder('Search subjects…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible();
});
