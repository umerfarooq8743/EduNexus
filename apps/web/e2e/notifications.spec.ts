import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: every run sends its own announcement.
test('notifications: a campus admin announces to teachers and a teacher reads it', async ({ browser }) => {
  const admin = await browser.newPage({ storageState: storageFor('campusAdmin') });
  const title = unique('Staff meeting ');
  await admin.goto('/notifications/manage');
  await waitForTable(admin);
  await admin.getByRole('button', { name: 'New announcement' }).click();
  const dialog = admin.getByRole('dialog', { name: 'New announcement' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Message').fill('Please meet in the staff room at 2 pm.');
  await dialog.getByRole('checkbox', { name: 'Teacher', exact: true }).click();
  await expect(dialog.getByRole('checkbox', { name: 'In-app' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Send now' }).click();
  await expect(toast(admin, 'Announcement sent')).toBeVisible();
  await expect(admin.getByRole('row').filter({ hasText: title }).getByText('Sent', { exact: true })).toBeVisible();

  await admin.getByRole('tab', { name: 'Delivery log' }).click();
  await expect(admin.getByRole('combobox', { name: 'Channel' })).toBeVisible();
  await admin.close();

  const teacher = await browser.newPage({ storageState: storageFor('teacher') });
  await teacher.goto('/notifications');
  const item = teacher.getByRole('list', { name: 'Notifications' }).getByRole('button').filter({ hasText: title });
  await expect(item).toContainText('Unread');
  await expect(teacher.getByRole('button', { name: /^Notifications, \d+ unread$/ })).toBeVisible();
  await item.click();
  await expect(item).not.toContainText('Unread');

  // Teachers can follow the log but can't send or change settings.
  await teacher.goto('/notifications/manage');
  await expect(teacher.getByRole('tab', { name: 'Delivery log' })).toBeVisible();
  await expect(teacher.getByRole('button', { name: 'New announcement' })).toHaveCount(0);
  await expect(teacher.getByRole('tab', { name: 'Settings' })).toHaveCount(0);
  await teacher.close();
});

test('notifications: org admins see channel status; others are kept out', async ({ browser }) => {
  const admin = await browser.newPage({ storageState: storageFor('orgAdmin') });
  await admin.goto('/notifications/manage');
  await admin.getByRole('tab', { name: 'Settings' }).click();
  await expect(admin.getByRole('heading', { name: 'Events and channels' })).toBeVisible();
  await expect(admin.getByRole('switch', { name: 'Student absent by Email' })).toBeVisible();
  await admin.getByRole('button', { name: 'Edit Email wording for Student absent' }).click();
  await expect(admin.getByRole('dialog').getByText('{{studentName}}', { exact: false }).first()).toBeVisible();
  await admin.keyboard.press('Escape');
  await admin.close();

  const accountant = await browser.newPage({ storageState: storageFor('accountant') });
  await accountant.goto('/notifications/manage');
  await expect(accountant.getByRole('alert').filter({ hasText: 'don’t have access' })).toBeVisible();
  const res = await accountant.request.get('/api/v1/notification-deliveries');
  expect(res.status()).toBe(403);
  await accountant.close();
});
