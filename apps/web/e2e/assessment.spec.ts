import { expect, test, type Locator, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

/** Local YYYY-MM-DD, `offset` days from today. */
function isoDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function selectByText(select: Locator, text: string | RegExp) {
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value);
}

/** The newest matching toast (an earlier identical toast may still be on screen). */
const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

/** Fills a whole mark sheet: the first student absent, the rest with passing marks. */
async function fillSheet(page: Page) {
  const inputs = page.getByLabel(/^Marks for /);
  await expect(inputs.first()).toBeEditable();
  const count = await inputs.count();
  expect(count).toBeGreaterThan(1);
  await page.getByLabel(/ was absent$/).first().click();
  await expect(inputs.first()).toBeDisabled();
  // Validation: above the maximum is flagged and blocks submission.
  await inputs.nth(1).fill('60');
  await expect(page.getByText('Maximum is 50')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
  for (let i = 1; i < count; i++) await inputs.nth(i).fill(String(25 + (i % 20)));
  await expect(page.getByText('Maximum is 50')).toHaveCount(0);
}

test.describe.serial('exam lifecycle: date sheet → marks → approval → results → report card', () => {
  let examUrl = '';
  const examName = unique('Unit test ');

  test('an administrator creates an exam, adds a paper and schedules it', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
    await page.goto('/exams');
    await waitForTable(page);
    await page.getByRole('button', { name: 'New exam' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Exam name').fill(examName);
    await dialog.getByLabel('Type').selectOption('UNIT_TEST');
    await selectByText(dialog.getByLabel('Campus'), 'Crescent Main Campus');
    await expect(dialog.getByLabel('Academic year').locator('option', { hasText: '(current)' })).toBeAttached();
    await dialog.getByLabel('Start date').fill(isoDay(-3));
    await dialog.getByLabel('End date').fill(isoDay(-1));
    await expect(dialog.getByLabel('Grading scale')).not.toHaveValue('');
    await dialog.getByRole('button', { name: 'Create exam' }).click();

    await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    examUrl = new URL(page.url()).pathname;
    await expect(page.getByRole('heading', { name: examName })).toBeVisible();
    await expect(page.getByText('Draft', { exact: true })).toBeVisible();

    // Scheduling needs at least one paper.
    await expect(page.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    await page.getByRole('button', { name: 'Add paper' }).click();
    const paper = page.getByRole('dialog');
    await selectByText(paper.getByLabel('Class'), 'Grade 5');
    await selectByText(paper.getByLabel('Subject'), 'Mathematics');
    await paper.getByLabel('Date').fill(isoDay(-2));
    await paper.getByLabel('Maximum marks').fill('50');
    await paper.getByLabel('Pass marks').fill('20');
    await paper.getByRole('button', { name: 'Add paper' }).click();
    await expect(toast(page, 'Paper added')).toBeVisible();
    await expect(page.getByRole('row', { name: /Mathematics/ })).toBeVisible();

    await page.getByRole('button', { name: 'Schedule' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Schedule' }).click();
    await expect(toast(page, 'Exam scheduled')).toBeVisible();
    await expect(page.getByText('Scheduled', { exact: true })).toBeVisible();
    await page.close();
  });

  test('the subject teacher enters marks for each section and submits them', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto(`${examUrl}?tab=marks`);
    // Teachers cannot change the exam itself.
    await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
    for (const section of ['Grade 5 – A', 'Grade 5 – B']) {
      await page.getByRole('row', { name: new RegExp(section) }).getByRole('link', { name: 'Enter marks' }).click();
      await expect(page.getByRole('heading', { name: new RegExp(`Mathematics · ${section}`) })).toBeVisible({ timeout: 60_000 });
      await fillSheet(page);
      await page.getByRole('button', { name: 'Submit for approval' }).click();
      await expect(toast(page, 'Submitted for approval')).toBeVisible();
      await expect(page.getByText('Submitted for approval.')).toBeVisible();
      await expect(page.getByLabel(/^Marks for /).nth(1)).toBeDisabled();
      await page.getByRole('link', { name: 'Mark sheets' }).click();
      await expect(page.getByRole('row', { name: new RegExp(section) }).getByText('Submitted')).toBeVisible();
    }
    await page.close();
  });

  test('an approver approves both sheets, publishes results and opens a report card', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('orgAdmin') });
    await page.goto(`${examUrl}?tab=results`);
    await expect(page.getByText('0 of 2 mark sheets approved')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Publish results' })).toBeDisabled();
    await expect(page.getByText('Results preview')).toBeVisible();

    await page.goto(`${examUrl}?tab=marks`);
    for (const section of ['Grade 5 – A', 'Grade 5 – B']) {
      await page.getByRole('row', { name: new RegExp(section) }).getByRole('link', { name: 'Review' }).click();
      await page.getByRole('button', { name: 'Approve' }).click();
      await expect(toast(page, 'Mark sheet approved')).toBeVisible();
      await page.getByRole('link', { name: 'Mark sheets' }).click();
      await expect(page.getByRole('row', { name: new RegExp(section) }).getByText('Approved')).toBeVisible();
    }

    await page.getByRole('tab', { name: 'Results' }).click();
    await expect(page.getByText('2 of 2 mark sheets approved')).toBeVisible();
    await page.getByRole('button', { name: 'Publish results' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(toast(page, 'Results published')).toBeVisible();
    await expect(page.getByText('Published results')).toBeVisible();
    await expect(page.getByText('Results are published')).toBeVisible();
    // The absent student fails; the rest pass with 25+ out of 50.
    await expect(page.getByRole('cell', { name: 'Fail' }).first()).toBeVisible();
    await expect(page.getByText(/Published by .+ for \d+ students/)).toBeVisible();

    await page.getByRole('link', { name: 'Report card' }).first().click();
    await expect(page).toHaveURL(/\/report-cards\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByText('Report card', { exact: true })).toBeVisible();
    await expect(page.getByText(examName)).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Mathematics' })).toBeVisible();
    await expect(page.getByText(/Passing requires every paper passed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
    await page.close();
  });

  test('published marks are locked for the teacher', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('teacher') });
    await page.goto(`${examUrl}?tab=marks`);
    await page.getByRole('row', { name: /Grade 5 – A/ }).getByRole('link', { name: 'View' }).click();
    await expect(page.getByText('Results are published. Marks are locked.')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await page.close();
  });
});

test.describe('assignments', () => {
  test.use({ storageState: storageFor('teacher') });

  test('a teacher sets work for a section they teach and grades a submission', async ({ page }) => {
    const title = unique('Fractions ');
    await page.goto('/assignments');
    await waitForTable(page);
    await page.getByRole('button', { name: 'New assignment' }).click();
    const dialog = page.getByRole('dialog');
    await selectByText(dialog.getByLabel('Section'), 'Grade 5 – A');
    await expect(dialog.getByLabel('Subject')).toHaveValue(/.+/);
    // Only taught subjects are offered: the teacher teaches Mathematics alone here.
    await expect(dialog.getByLabel('Subject').locator('option', { hasText: 'English' })).toHaveCount(0);
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByLabel('Due on').fill(isoDay(7));
    await dialog.getByLabel('Maximum marks').fill('10');
    await dialog.getByRole('button', { name: 'Set assignment' }).click();

    await expect(page).toHaveURL(/\/assignments\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const status = page.getByLabel(/^Status for /).first();
    await status.selectOption('GRADED');
    const marks = page.getByLabel(/^Marks for /).first();
    await marks.fill('12');
    await expect(page.getByText('Maximum is 10')).toBeVisible();
    await marks.fill('8.5');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(toast(page, '1 submission(s) saved')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/^Status for /).first()).toHaveValue('GRADED');
    await expect(page.getByLabel(/^Marks for /).first()).toHaveValue('8.5');
    await expect(page.getByText(/1\/\d+ handed in/)).toBeVisible();
    // Handed-in work cannot be deleted.
    await expect(page.getByRole('button', { name: 'Delete assignment' })).toHaveCount(0);
  });

  test('teachers cannot create exams', async ({ page }) => {
    await page.goto('/exams');
    await waitForTable(page);
    await expect(page.getByRole('button', { name: 'New exam' })).toHaveCount(0);
  });
});
