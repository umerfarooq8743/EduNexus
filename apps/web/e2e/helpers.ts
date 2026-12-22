import { expect, type Page } from '@playwright/test';

export const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'Demo-Password-2026';

export const ACCOUNTS = {
  orgAdmin: 'org.admin@crescent.demo',
  campusAdmin: 'campus.admin@crescent.demo',
  teacher: 'teacher@crescent.demo',
  accountant: 'accountant@crescent.demo',
  financeManager: 'finance.manager@crescent.demo',
  hrManager: 'hr.manager@crescent.demo',
  principal: 'principal@crescent.demo',
  librarian: 'librarian@crescent.demo',
  transportManager: 'transport@crescent.demo',
  inventoryManager: 'inventory@crescent.demo',
} as const;

export const storageFor = (role: keyof typeof ACCOUNTS) => `e2e/.auth/${role}.json`;

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export const unique = (prefix: string) =>
  `${prefix}${Date.now().toString(36).toUpperCase().slice(-6)}`;

/** Wait until the main data table has finished loading. */
export async function waitForTable(page: Page) {
  await expect(page.getByText(/Showing \d|No records/)).toBeVisible();
}
