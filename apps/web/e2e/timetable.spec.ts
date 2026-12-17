import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: each run generates and publishes a new timetable, which archives the previous one.
test.describe.serial('timetable: CP-SAT generation → adjust → publish → my timetable', () => {
  const name = unique('Term timetable ');

  test('a campus admin generates, adjusts and publishes a timetable', async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await browser.newPage({ storageState: storageFor('campusAdmin') });
    await page.goto('/timetable');
    await waitForTable(page);
    await page.getByRole('button', { name: 'Generate timetable' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    // The pre-check summarises the inputs before anything is solved.
    await expect(dialog.getByText(/\d+ lessons for \d+ sections/)).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByText(/^Must fix:/)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Generate' }).click();
    await expect(toast(page, /Timetable TT-\d{4}-\d{4} generated · \d+ lessons/)).toBeVisible({ timeout: 90_000 });
    await page.waitForURL(/\/timetable\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name, { timeout: 60_000 });
    await expect(page.getByText('Period 1').first()).toBeVisible();

    // Moving a lesson onto a period the section already uses is refused with the reason.
    const lessons = page.locator('table button');
    await expect(lessons.first()).toBeVisible();
    const target = (await lessons.nth(1).getAttribute('aria-label'))!; // e.g. "English, Tuesday Period 2"
    const [, day, period] = /, (\w+) (.+)$/.exec(target)!;
    await lessons.first().click();
    const move = page.getByRole('dialog');
    await move.getByLabel('Day').selectOption({ label: day! });
    const periodSelect = move.getByLabel('Period');
    await periodSelect.selectOption(await periodSelect.locator('option', { hasText: period! }).first().getAttribute('value'));
    await move.getByRole('button', { name: 'Move lesson' }).click();
    await expect(toast(page, /already has/)).toBeVisible();
    await move.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('tab', { name: 'By teacher' }).click();
    await expect(page.getByLabel('Teacher')).toBeVisible();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(toast(page, /Timetable TT-\d{4}-\d{4} published/)).toBeVisible();
    await expect(page.getByText(/^Published \d.* by /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);
    await page.close();
  });

  test('a teacher sees their own lessons and cannot generate timetables', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto('/timetable/mine');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('My timetable');
    await expect(page.getByText('Mathematics').first()).toBeVisible();
    await expect(page.getByText(/Grade 5 – A/).first()).toBeVisible();
    expect((await page.request.get('/api/v1/timetables/check')).status()).toBe(403);
    await page.close();
  });
});
