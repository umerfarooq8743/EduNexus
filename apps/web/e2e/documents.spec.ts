import { expect, test, type Page } from '@playwright/test';
import { storageFor, unique } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Repeatable: the uploaded files are deleted again.
test('documents: upload for a student, download, keep from teachers, delete', async ({ browser }) => {
  const admin = await browser.newPage({ storageState: storageFor('campusAdmin') });
  const title = unique('Form B ');
  const dialog = admin.getByRole('dialog');
  // 2 MB: larger than any JSON request, so the proxy in front of the API is tested too.
  const buffer = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2 * 1024 * 1024, 32), Buffer.from('\n%%EOF')]);
  await admin.goto('/documents');
  await admin.getByRole('button', { name: 'Upload' }).click();
  await dialog.getByLabel('File').setInputFiles({ name: 'virus.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  await expect(dialog.getByText('This file type can’t be stored.')).toBeVisible();
  await dialog.getByLabel('File').setInputFiles({ name: 'form-b.pdf', mimeType: 'application/pdf', buffer });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('About').selectOption('STUDENT');
  await dialog.getByLabel('Category').selectOption('IDENTITY');
  await dialog.getByLabel('Student', { exact: true }).fill('ali');
  await dialog.getByRole('listbox', { name: 'Matching students' }).getByRole('option').first().click();
  await dialog.getByRole('button', { name: 'Upload' }).click();
  await expect(toast(admin, 'Document uploaded')).toBeVisible();

  const teacher = await browser.newPage({ storageState: storageFor('teacher') });
  await teacher.goto('/documents');
  await expect(teacher.getByText(/Showing \d|No documents/)).toBeVisible();
  await expect(teacher.getByText(title)).toHaveCount(0);
  await expect(teacher.getByRole('button', { name: 'Upload' })).toHaveCount(0);
  await teacher.close();

  // The same file is on the student's profile.
  await admin.getByRole('row').filter({ hasText: title }).getByRole('link').click();
  await admin.getByRole('tab', { name: 'Documents' }).click();
  const download = admin.waitForEvent('download');
  await admin.getByRole('button', { name: `Download ${title}` }).click();
  expect((await download).suggestedFilename()).toBe('form-b.pdf');
  await admin.getByRole('button', { name: `Delete ${title}` }).click();
  await dialog.getByRole('button', { name: 'Delete document' }).click();
  await expect(toast(admin, 'Document deleted')).toBeVisible();
  await expect(admin.getByText(title)).toHaveCount(0);
  await admin.close();
});
