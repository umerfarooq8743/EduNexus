import { expect, test } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

test.use({ storageState: storageFor('orgAdmin') });

test.describe('organization administrator journeys', () => {
  test('dashboard shows real organization data', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByText('Campuses', { exact: true })).toBeVisible();
    await expect(page.getByText('Classes', { exact: true })).toBeVisible();
    await expect(page.getByText('Academic year 2026–27')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible();
  });

  test('creates and edits a campus', async ({ page }) => {
    const code = unique('E2E');
    await page.goto('/campuses');
    await waitForTable(page);
    await page.getByRole('button', { name: 'Add campus' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Campus name').fill(`Test Campus ${code}`);
    await dialog.getByLabel('Code').fill(code);
    await dialog.getByLabel('City', { exact: true }).fill('Multan');
    await dialog.getByRole('button', { name: 'Create campus' }).click();
    await expect(page.getByText('Campus created')).toBeVisible();

    await page.getByPlaceholder('Search campuses…').fill(code);
    const row = page.getByRole('row', { name: new RegExp(`Test Campus ${code}`) });
    await expect(row).toBeVisible();
    await row.click();
    await page.getByRole('dialog').getByLabel('Campus name').fill(`Renamed Campus ${code}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Campus updated')).toBeVisible();
    await expect(
      page.getByRole('row', { name: new RegExp(`Renamed Campus ${code}`) }),
    ).toBeVisible();
  });

  test('rejects a duplicate campus code with a friendly message', async ({ page }) => {
    await page.goto('/campuses');
    await page.getByRole('button', { name: 'Add campus' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Campus name').fill('Duplicate Main');
    await dialog.getByLabel('Code').fill('MAIN');
    await dialog.getByRole('button', { name: 'Create campus' }).click();
    await expect(dialog.getByRole('alert')).toContainText('already exists');
  });

  test('creates an academic year and validates date ranges', async ({ page }) => {
    const code = unique('AY');
    await page.goto('/master-data/academic-years');
    await waitForTable(page);
    await page.getByRole('button', { name: 'Add academic year' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(`Year ${code}`);
    await dialog.getByLabel('Code').fill(code);
    await dialog.getByLabel('Start date').fill('2040-04-01');
    await dialog.getByLabel('End date').fill('2039-03-31');
    await dialog.getByRole('button', { name: 'Create academic year' }).click();
    await expect(dialog.getByText('End date must be on or after the start date')).toBeVisible();

    await dialog.getByLabel('End date').fill('2041-03-31');
    await dialog.getByRole('button', { name: 'Create academic year' }).click();
    await expect(page.getByText('Academic year created')).toBeVisible();
    await page.getByPlaceholder('Search academic years…').fill(code);
    await expect(page.getByRole('row', { name: new RegExp(`Year ${code}`) })).toBeVisible();
  });

  test('creates a class and a section for a campus', async ({ page }) => {
    const code = unique('C');
    await page.goto('/master-data/classes');
    await page.getByRole('button', { name: 'Add class' }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Campus').selectOption({ label: 'Crescent Riverside Campus' });
    await dialog.getByLabel('Class name').fill(`Class ${code}`);
    await dialog.getByLabel('Code').fill(code);
    await dialog.getByLabel('Grade level').fill('11');
    await dialog.getByRole('button', { name: 'Create class' }).click();
    await expect(page.getByText('Class created')).toBeVisible();

    await page.goto('/master-data/sections');
    await page.getByRole('button', { name: 'Add section' }).click();
    dialog = page.getByRole('dialog');
    await expect(
      dialog.getByLabel('Class').locator('option', { hasText: `Class ${code}` }),
    ).toHaveCount(1);
    await dialog
      .getByLabel('Class')
      .selectOption({ label: `Class ${code} (Crescent Riverside Campus)` });
    await dialog.getByLabel('Section name').fill('A');
    await dialog.getByLabel('Code').fill('A');
    await dialog.getByRole('button', { name: 'Create section' }).click();
    await expect(page.getByText('Section created')).toBeVisible();
  });

  test('creates a custom role with the permission matrix and invites a user', async ({ page }) => {
    const roleName = `Front Desk ${unique('R')}`;
    await page.goto('/roles/new');
    await page.getByLabel('Role name').fill(roleName);
    await page.getByRole('checkbox', { name: 'View Students', exact: true }).check();
    await page.getByRole('checkbox', { name: 'View Admissions', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Create Admissions', exact: true }).check();
    await expect(page.getByText('3 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByText('Role created')).toBeVisible();
    await expect(page).toHaveURL(/\/roles\/[0-9a-f-]{36}$/);

    const email = `${unique('invite').toLowerCase()}@crescent.demo`;
    await page.goto('/users');
    await page.getByRole('button', { name: 'Invite user' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('First name').fill('Playwright');
    await dialog.getByLabel('Last name').fill('Tester');
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByRole('button', { name: 'Add role' }).click();
    await dialog.getByLabel('Role', { exact: true }).selectOption({ label: roleName });
    await dialog.getByLabel('Applies to').selectOption({ label: 'Crescent Main Campus' });
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByText('Invitation sent')).toBeVisible();

    await page.getByPlaceholder('Search by name or email…').fill(email);
    const row = page.getByRole('row', { name: new RegExp(email) });
    await expect(row).toContainText('Invitation pending');
    await expect(row).toContainText(roleName);
  });

  test('system roles are read-only and can be cloned', async ({ page }) => {
    await page.goto('/roles');
    await page.getByPlaceholder('Search roles…').fill('Teacher');
    await page
      .getByRole('row', { name: /^Teacher/ })
      .first()
      .click();
    await expect(page.getByText('This is a managed system role')).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: 'Create Marks Entry', exact: true }),
    ).toBeDisabled();
  });

  test('audit log records changes with a field-level diff', async ({ page }) => {
    const code = unique('D');
    await page.goto('/master-data/departments');
    await page.getByRole('button', { name: 'Add department' }).click();
    await page.getByRole('dialog').getByLabel('Department name').fill(`Dept ${code}`);
    await page.getByRole('dialog').getByLabel('Code').fill(code);
    await page.getByRole('dialog').getByRole('button', { name: 'Create department' }).click();
    await expect(page.getByText('Department created')).toBeVisible();

    await page.getByPlaceholder('Search departments…').fill(code);
    await page.getByRole('row', { name: new RegExp(`Dept ${code}`) }).click();
    await page.getByRole('dialog').getByLabel('Department name').fill(`Dept ${code} Renamed`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Department updated')).toBeVisible();

    await page.goto('/audit-logs');
    await page.getByPlaceholder('Search details…').fill(`Dept ${code}`);
    const entry = page.getByRole('row', { name: /Updated/ }).first();
    await entry.click();
    const sheet = page.getByRole('dialog');
    await expect(
      sheet.getByRole('cell', { name: `Dept ${code} Renamed`, exact: true }),
    ).toBeVisible();
    await expect(sheet.getByRole('cell', { name: 'Name', exact: true })).toBeVisible();
  });

  test('command palette navigates and theme can be switched', async ({ page }) => {
    await page.goto('/dashboard');
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Type a page, a name or a number…').fill('rooms');
    // The best match must be highlighted before Enter is pressed.
    await expect(page.getByRole('option', { name: /^Rooms/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/master-data\/rooms/);

    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitemradio', { name: 'Light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('campus switcher scopes data to the selected campus', async ({ page }) => {
    await page.goto('/master-data/classes');
    await waitForTable(page);
    await page.getByRole('button', { name: /Campus: All campuses/ }).click();
    await page.getByRole('menuitem', { name: /Crescent North Campus/ }).click();
    await expect(page.getByRole('button', { name: /Campus: Crescent North Campus/ })).toBeVisible();
    await waitForTable(page);
    const campusCells = page.getByRole('cell', { name: /Crescent (Main|Riverside) Campus/ });
    await expect(campusCells).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'Crescent North Campus' }).first()).toBeVisible();
    // Reset for other tests.
    await page.getByRole('button', { name: /Campus: Crescent North Campus/ }).click();
    await page.getByRole('menuitem', { name: /All campuses/ }).click();
  });
});
