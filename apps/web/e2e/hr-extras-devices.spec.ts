import { expect, test } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

// Phase E screens: leave encashment, one-off bonuses, attendance devices.
// Written against the demo seed; changes it makes are undone (bonus removed, device revoked) where the rules allow.

test.describe.serial('hr: encashment, bonuses and attendance devices', () => {
  test('leave page has an encashments tab and leave types show the encashment rule', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('hrManager') });
    await page.goto('/hr/leave');
    await page.getByRole('tab', { name: 'Encashments' }).click();
    await waitForTable(page);
    await expect(page.getByRole('button', { name: 'Encash leave' })).toBeVisible();
    await page.getByRole('tab', { name: 'Leave types' }).click();
    await waitForTable(page);
    await expect(page.getByRole('columnheader', { name: 'Encashment' })).toBeVisible();
    await page.close();
  });

  test('HR adds and removes a one-off bonus', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('hrManager') });
    const reason = unique('E2E bonus ');
    await page.goto('/payroll');
    await page.getByRole('tab', { name: 'Bonuses' }).click();
    await waitForTable(page);
    await page.getByRole('button', { name: 'Add bonus' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Employee').fill('a');
    await page.getByRole('option').first().click();
    await dialog.getByLabel('Amount').fill('1500');
    await dialog.getByLabel('Reason (shown on the payslip)').fill(reason);
    await dialog.getByRole('button', { name: 'Add bonus' }).click();
    await expect(page.getByText(reason)).toBeVisible();
    await page.getByRole('row', { name: new RegExp(reason) }).getByRole('button', { name: /Remove bonus/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove bonus' }).click();
    await expect(page.getByText(reason)).toHaveCount(0);
    await page.close();
  });

  test('HR registers a device, sees the token once, and revokes it', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('hrManager') });
    const name = unique('E2E reader ');
    await page.goto('/hr/attendance');
    await page.getByRole('tab', { name: 'Devices and punches' }).click();
    await page.getByLabel('Start time').fill('08:00');
    await page.getByLabel('Grace (minutes)').fill('10');
    await page.getByRole('button', { name: 'Save' }).first().click();
    await page.getByRole('button', { name: 'Register device' }).click();
    await page.getByRole('dialog').getByLabel('Name').fill(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Register device' }).click();
    const token = page.getByRole('dialog').getByLabel('Device token');
    await expect(token).toHaveValue(/^dvc_/);
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    const row = page.locator('div.rounded-md.border', { hasText: name });
    await row.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke device' }).click();
    await expect(row.getByText('Revoked')).toBeVisible();
    await page.close();
  });
});
