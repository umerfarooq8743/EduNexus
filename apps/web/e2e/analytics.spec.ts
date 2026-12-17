import { expect, test } from '@playwright/test';
import { storageFor, waitForTable } from './helpers';

test.describe('performance analytics', () => {
  test('a campus admin sees live risk signals, reasons and comparisons', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await page.goto('/analytics');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Performance analytics', { timeout: 60_000 });
    await expect(page.getByText('Students assessed')).toBeVisible({ timeout: 60_000 });
    for (const label of ['High risk', 'Needs attention', 'On track']) await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
    await waitForTable(page);
    await expect(page.getByRole('heading', { name: 'Students to watch' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Section comparison' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Average score, pass rate and attendance by section/ })).toBeVisible();
    // Without an API key the AI summary says it is off instead of pretending to work.
    await expect(page.getByText(/AI summaries are turned off/)).toBeVisible();
    expect((await page.request.post('/api/v1/analytics/summary', { data: {} })).status()).toBeGreaterThanOrEqual(400);

    // Filtering by risk level reloads the table from the server.
    await page.getByLabel('Risk level').selectOption('HIGH');
    await expect(page.getByText(/Showing \d|No students match/)).toBeVisible();
    const badges = page.locator('table').first().getByText(/^(Needs attention|On track)$/);
    await expect(badges).toHaveCount(0);
    await page.close();
  });

  test('teachers see their own sections; staff without access are refused', async ({ browser }) => {
    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    const res = await teacher.request.get('/api/v1/analytics/overview');
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { sections: { section: { name: string } }[] };
    const admin = await browser.newPage({ storageState: storageFor('campusAdmin') });
    const all = (await (await admin.request.get('/api/v1/analytics/overview')).json()) as { sections: unknown[] };
    expect(body.sections.length).toBeLessThanOrEqual(all.sections.length);
    await teacher.close();
    await admin.close();

    const accountant = await browser.newPage({ storageState: storageFor('accountant') });
    expect((await accountant.request.get('/api/v1/analytics/at-risk')).status()).toBe(403);
    await accountant.goto('/dashboard');
    await expect(accountant.getByRole('link', { name: 'Performance analytics' })).toHaveCount(0);
    await accountant.close();
  });
});
