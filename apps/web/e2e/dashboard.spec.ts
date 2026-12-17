import { expect, test } from '@playwright/test';
import { storageFor } from './helpers';

test.describe('role-aware dashboard and campus comparison', () => {
  test('an organization admin sees today’s figures and compares campuses', async ({ browser }) => {
    test.setTimeout(150_000);
    const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: /^Today/ })).toBeVisible({ timeout: 60_000 });
    for (const label of ['Attendance today', 'Collected today', 'Applications waiting', 'Staff present today', 'Waiting for your approval']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible({ timeout: 30_000 });
    }
    const card = page.locator('div').filter({ has: page.getByText('Campus comparison', { exact: true }) }).filter({ has: page.getByRole('table') }).last();
    await expect(card.getByRole('columnheader', { name: 'Active students' })).toBeVisible({ timeout: 30_000 });
    expect(await card.getByRole('row').count()).toBeGreaterThanOrEqual(4); // header + the three demo campuses (E2E runs add more)

    await page.getByRole('link', { name: 'Compare in detail' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Campus comparison', { timeout: 60_000 });
    await expect(page.getByRole('img', { name: /Student attendance by campus/ })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Chart').selectOption({ label: 'Payroll (net)' });
    await expect(page.getByRole('img', { name: /Payroll \(net\) by campus/ }).or(page.getByText(/No payroll \(net\) figures/))).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Overdue' })).toBeVisible();
    await expect(page.getByText('No access', { exact: true })).toHaveCount(0);
    await page.close();
  });

  test('each role gets its own widgets, enforced by the API', async ({ browser }) => {
    test.setTimeout(150_000);
    // Teachers: their day and their registers, no campus totals or comparison.
    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    await teacher.goto('/dashboard');
    await expect(teacher.getByText('My day', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(teacher.getByText('Attendance registers')).toBeVisible();
    await expect(teacher.getByText('Grade 5 – A').first()).toBeVisible();
    await expect(teacher.getByText('Attendance today', { exact: true })).toHaveCount(0);
    await expect(teacher.getByText('Collected today', { exact: true })).toHaveCount(0);
    const res = await teacher.request.get('/api/v1/analytics/campuses');
    expect(res.status()).toBe(200);
    expect((await res.json()).campuses).toEqual([]);
    await teacher.close();

    // Accountants: fees, no students, staff or comparison.
    const accountant = await browser.newPage({ storageState: storageFor('accountant') });
    await accountant.goto('/dashboard');
    await expect(accountant.getByText('Collected today', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(accountant.getByText('Overdue fees', { exact: true })).toBeVisible();
    await expect(accountant.getByText('Staff present today', { exact: true })).toHaveCount(0);
    await expect(accountant.getByText('Campus comparison', { exact: true })).toHaveCount(0);
    expect((await accountant.request.get('/api/v1/analytics/campuses')).status()).toBe(403);
    const today = await (await accountant.request.get('/api/v1/dashboard/today')).json();
    expect(today).toMatchObject({ attendance: null, admissions: null, staff: null, payroll: null });
    await accountant.close();
  });
});
