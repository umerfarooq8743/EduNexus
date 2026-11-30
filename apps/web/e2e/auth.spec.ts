import { expect, test } from '@playwright/test';
import { ACCOUNTS, login } from './helpers';

test.describe('authentication', () => {
  test('redirects signed-out visitors to sign in and back after login', async ({ page }) => {
    await page.goto('/master-data');
    await expect(page).toHaveURL(/\/login\?next=%2Fmaster-data/);
    await page.getByLabel('Email address').fill(ACCOUNTS.orgAdmin);
    await page.getByLabel('Password', { exact: true }).fill('Demo-Password-2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/master-data$/);
    await expect(page.getByRole('heading', { name: 'Master data' })).toBeVisible();
  });

  test('shows a generic error for wrong credentials', async ({ page }) => {
    await login(page, ACCOUNTS.teacher, 'Wrong-Password-1');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Invalid email or password' }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('validates the form before submitting', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter a valid email address')).toBeVisible();
    await expect(page.getByText('Password is required')).toBeVisible();
  });

  test('signs out and protects the app afterwards', async ({ page }) => {
    await login(page, ACCOUNTS.teacher);
    await expect(page).toHaveURL(/\/dashboard/);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('forgot password always confirms without revealing accounts', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill('nobody@crescent.demo');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  });
});
