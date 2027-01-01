import { expect, test } from '@playwright/test';
import { storageFor } from './helpers';

test.describe('analytics trends and export', () => {
  test('a campus admin takes a snapshot, sees the trend charts and the table, and exports', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await page.goto('/analytics/trends');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics trends', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Take snapshot now' }).click();
    await expect(page.getByText(/Snapshot taken for/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('img', { name: /Attendance by day/ })).toBeVisible();
    await page.getByLabel('Show as').selectOption('table');
    await expect(page.getByRole('columnheader', { name: 'Pass rate' })).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Analytics trends' }).click();
    await page.getByRole('menuitem', { name: 'CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/^analytics-history-\d{4}-\d{2}-\d{2}\.csv$/);
    await page.close();
  });

  test('staff without analytics export get no export button and a 403 from the server', async ({ browser }) => {
    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    expect((await teacher.request.post('/api/v1/analytics/export', { data: { view: 'SECTIONS', format: 'CSV' } })).status()).toBe(403);
    expect((await teacher.request.post('/api/v1/analytics/snapshots', { data: {} })).status()).toBe(403);
    await teacher.goto('/analytics');
    await expect(teacher.getByRole('heading', { level: 1 })).toHaveText('Performance analytics', { timeout: 60_000 });
    await expect(teacher.getByRole('button', { name: /^Export / })).toHaveCount(0);
    await teacher.close();
  });
});

test.describe('timetable setup', () => {
  test('a campus admin marks a teacher unavailable and the generator check counts the rule', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await page.goto('/timetable/setup');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Timetable setup', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Edit' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Unavailable', exact: true }).click();
    await dialog.getByRole('button', { name: /^Monday .*: Available$/ }).first().click();
    await expect(dialog.getByRole('button', { name: /^Monday .*: Unavailable$/ })).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/Availability of .* saved/)).toBeVisible();
    await expect(page.getByText(/1 unavailable/).first()).toBeVisible();

    // Put it back so other journeys see the seeded data unchanged.
    await page.getByRole('button', { name: 'Edit' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove all rules' }).click();
    await expect(page.getByText(/is available every period again/)).toBeVisible();
    await page.close();
  });
});
