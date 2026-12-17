import { expect, test, type Locator, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

/** Select the first option whose text contains `text` (labels include capacity and campus suffixes). */
async function selectByText(select: Locator, text: string | RegExp) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  expect(value, `option ${String(text)}`).toBeTruthy();
  await select.selectOption(value);
}

async function selectFirstReal(select: Locator) {
  await expect(select.locator('option').nth(1)).toBeAttached();
  const value = await select.locator('option').nth(1).getAttribute('value');
  await select.selectOption(value);
}

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text });

test.describe('student administration', () => {
  test.use({ storageState: storageFor('orgAdmin') });

  test('registers a student and opens the 360° profile', async ({ page }) => {
    const last = unique('Reg');
    await page.goto('/students/new');
    await page.getByLabel('First name').first().fill('Zara');
    await page.getByLabel('Last name').first().fill(last);
    await page.getByLabel('Gender').first().selectOption('FEMALE');
    await page.getByLabel('Date of birth').fill('2017-04-12');
    await selectByText(page.getByLabel('Section'), 'Grade 3 – A');

    const guardian = page.locator('fieldset').first();
    await guardian.getByLabel('First name').fill('Imran');
    await guardian.getByLabel('Last name').fill(last);
    await guardian.getByLabel('Phone', { exact: true }).fill('+92 300 5550101');
    await page.getByRole('button', { name: 'Register student' }).click();

    // The first visit compiles the profile route under `next dev`, which can take a while.
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: `Zara ${last}` })).toBeVisible();
    await expect(page.getByText(/[A-Z]+-\d{4}-\d{4}/).first()).toBeVisible();

    await page.goto('/students');
    await waitForTable(page);
    await page.getByPlaceholder(/Search/).fill(last);
    await expect(page.getByRole('row', { name: new RegExp(`Zara ${last}`) })).toBeVisible();
  });

  test('shows field errors for an incomplete registration', async ({ page }) => {
    await page.goto('/students/new');
    await page.getByRole('button', { name: 'Register student' }).click();
    await expect(page.getByText(/First name is required|required/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/students\/new$/);
  });

  test('takes an application from submission to admission', async ({ page }) => {
    const last = unique('Adm');
    await page.goto('/admissions');
    await page.getByRole('button', { name: 'New application' }).click();
    const form = page.getByRole('dialog');
    await selectByText(form.getByLabel('Class applied for'), 'Grade 2');
    await form.getByLabel('First name').first().fill('Hamza');
    await form.getByLabel('Last name').first().fill(last);
    await form.getByLabel('Date of birth').fill('2018-09-01');
    await form.getByLabel('First name').nth(1).fill('Bilal');
    await form.getByLabel('Last name').nth(1).fill(last);
    await form.getByLabel('Phone').fill('+92 321 5550202');
    await form.getByRole('button', { name: 'Submit application' }).click();
    await expect(toast(page, 'Application submitted')).toBeVisible();

    // The new application opens in the detail view.
    const detail = page.getByRole('dialog');
    await expect(detail.getByText(`Hamza ${last}`)).toBeVisible();
    await detail.getByRole('button', { name: 'Approve' }).click();
    await detail.getByRole('button', { name: 'Confirm' }).click();
    await expect(toast(page, 'Application approved')).toBeVisible();

    await detail.getByRole('button', { name: 'Admit student' }).click();
    const admit = page.getByRole('dialog').last();
    await selectFirstReal(admit.getByLabel('Section'));
    await admit.getByRole('button', { name: 'Admit student' }).click();
    // The first visit compiles the profile route under `next dev`, which can take a while.
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: `Hamza ${last}` })).toBeVisible();
  });

  test('requires a reason to reject an application', async ({ page }) => {
    const last = unique('Rej');
    await page.goto('/admissions');
    await page.getByRole('button', { name: 'New application' }).click();
    const form = page.getByRole('dialog');
    await selectByText(form.getByLabel('Class applied for'), 'Grade 1');
    await form.getByLabel('First name').first().fill('Sara');
    await form.getByLabel('Last name').first().fill(last);
    await form.getByLabel('Date of birth').fill('2019-02-02');
    await form.getByLabel('First name').nth(1).fill('Kamran');
    await form.getByLabel('Last name').nth(1).fill(last);
    await form.getByLabel('Phone').fill('+92 333 5550303');
    await form.getByRole('button', { name: 'Submit application' }).click();

    const detail = page.getByRole('dialog');
    await detail.getByRole('button', { name: 'Reject' }).click();
    const confirm = detail.getByRole('button', { name: 'Confirm' });
    await expect(confirm).toBeDisabled();
    await detail.getByLabel(/reason/).fill('Class is full for this year');
    await confirm.click();
    await expect(toast(page, 'Application rejected')).toBeVisible();
    await expect(detail.getByText('Rejected').first()).toBeVisible();
  });

  test('records an enquiry', async ({ page }) => {
    const name = `Enquiry ${unique('Q')}`;
    await page.goto('/admissions?tab=enquiries');
    await page.getByRole('button', { name: 'New enquiry' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Student name').fill(name);
    await dialog.getByLabel('Guardian name').fill('Asif Raza');
    await dialog.getByLabel('Phone').fill('+92 300 5550404');
    await dialog.getByRole('button', { name: 'Save enquiry' }).click();
    await expect(toast(page, 'Enquiry recorded')).toBeVisible();
    await waitForTable(page);
    await page.getByPlaceholder(/Search/).fill(name);
    await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  });

  test('shows attendance overview and the curriculum', async ({ page }) => {
    await page.goto('/attendance?tab=overview');
    await expect(page.getByText('Sections marked')).toBeVisible();
    await page.goto('/academics');
    await expect(page.getByRole('columnheader', { name: 'Periods / week' })).toBeVisible();
    await page.getByRole('tab', { name: 'Teacher assignments' }).click();
    await waitForTable(page);
    await expect(page.getByRole('cell', { name: /Mathematics/ }).first()).toBeVisible();
  });
});

test.describe('teacher access', () => {
  test.use({ storageState: storageFor('teacher') });

  test('sees only assigned sections in the attendance register', async ({ page }) => {
    await page.goto('/attendance');
    const section = page.getByLabel('Section');
    await expect(section.locator('option')).toHaveCount(4); // placeholder + 3 assigned sections
    const labels = (await section.locator('option').allTextContents()).slice(1);
    expect(labels.sort()).toEqual(['Grade 5 – A', 'Grade 5 – B', 'Grade 6 – A']);
    await selectByText(section, 'Grade 5 – A');
    await expect(page.getByText('Enrolled', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Grade 5 – A/ })).toBeVisible();
  });

  test('cannot promote students and the API only returns their own students', async ({ page }) => {
    await page.goto('/students/promotions');
    await expect(page.getByText('You do not have permission to promote students.')).toBeVisible();

    // page.request shares the signed-in session; the web app proxies /api/v1 to the API.
    const options = await page.request.get('/api/v1/academics/options');
    expect(options.ok()).toBeTruthy();
    const { sections } = (await options.json()) as { sections: { id: string }[] };
    expect(sections).toHaveLength(3);
    const allowed = new Set(sections.map((s) => s.id));

    const list = await page.request.get('/api/v1/students?pageSize=100');
    expect(list.ok()).toBeTruthy();
    const { items } = (await list.json()) as { items: { currentEnrollment: { section: { id: string } } | null }[] };
    expect(items.length).toBeGreaterThan(0);
    for (const s of items) expect(allowed.has(s.currentEnrollment!.section.id)).toBe(true);
  });
});
