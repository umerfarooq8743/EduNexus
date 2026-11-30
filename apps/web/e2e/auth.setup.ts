import { expect, test as setup } from '@playwright/test';
import { ACCOUNTS, login, storageFor } from './helpers';

for (const [role, email] of Object.entries(ACCOUNTS)) {
  setup(`authenticate ${role}`, async ({ page }) => {
    await login(page, email);
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Good');
    await page.context().storageState({ path: storageFor(role as keyof typeof ACCOUNTS) });
  });
}
