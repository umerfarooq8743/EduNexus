import { expect, test, type Locator, type Page } from '@playwright/test';
import { CSRF_COOKIE, CSRF_HEADER } from '@school/shared';
import { storageFor, unique, waitForTable } from './helpers';

const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

async function selectByText(select: Locator, text: string | RegExp) {
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value);
}

/** Calls the API from inside the signed-in page (cookies + CSRF header), for test setup only. */
async function apiCall(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ method, path, body, cookie, header }) => {
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith(`${cookie}=`))
        ?.split('=')[1];
      const res = await fetch(`/api/v1${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(csrf ? { [header]: decodeURIComponent(csrf) } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json().catch(() => null)) as { items?: { id: string; status: string; note: string | null }[] } | null };
    },
    { method, path, body, cookie: CSRF_COOKIE, header: CSRF_HEADER },
  );
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The next weekday after today (leave in the future can be cancelled by the employee). */
function nextWeekday() {
  const d = new Date();
  do d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  return iso(d);
}

function lastMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }) };
}

const NOTE = 'E2E payroll';

// Repeatable against the same database: the leave request is cancelled again and the payroll is reversed at the end.
test.describe.serial('hr: employees → leave approval → payroll with separation of duties', () => {
  const month = lastMonth();
  const reason = unique('Family event ');
  let runUrl = '';

  test('HR adds an employee', async ({ browser }) => {
    const page = await browser.newPage({ storageState: storageFor('hrManager') });
    await page.goto('/hr/employees');
    await waitForTable(page);
    await page.getByRole('button', { name: 'Add employee' }).click();
    const dialog = page.getByRole('dialog');
    const last = unique('Tester');
    await dialog.getByLabel('First name').fill('Ayesha');
    await dialog.getByLabel('Last name').fill(last);
    await selectByText(dialog.getByLabel('Campus'), 'Crescent Main Campus');
    await dialog.getByLabel('Joining date').fill(iso(new Date()));
    await dialog.getByRole('button', { name: 'Add employee' }).click();
    await expect(toast(page, /Employee added · /)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`Ayesha ${last}`);
    await page.close();
  });

  test('a teacher applies for leave, HR approves it, and the teacher cancels it', async ({ browser }) => {
    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    await teacher.goto('/hr/me');
    await teacher.getByRole('button', { name: 'Apply for leave' }).click();
    let dialog = teacher.getByRole('dialog');
    await selectByText(dialog.getByLabel('Leave type'), 'Casual leave');
    const day = nextWeekday();
    await dialog.getByLabel('First day').fill(day);
    await dialog.getByLabel('Last day').fill(day);
    await dialog.getByLabel('Reason').fill(reason);
    await dialog.getByRole('button', { name: 'Submit request' }).click();
    await expect(toast(teacher, /Leave requested · 1 working day/)).toBeVisible();
    // Payroll is out of a teacher's reach on the API too.
    expect((await teacher.request.get('/api/v1/payroll-runs')).status()).toBe(403);

    const hr = await browser.newPage({ storageState: storageFor('hrManager') });
    await hr.goto('/hr/leave');
    await waitForTable(hr);
    await hr.getByPlaceholder('Employee or reason…').fill(reason);
    const row = hr.getByRole('row').filter({ hasText: reason });
    await row.getByRole('button', { name: 'Approve' }).click();
    dialog = hr.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(toast(hr, 'Leave approved')).toBeVisible();

    await teacher.reload();
    const mine = teacher.getByRole('row').filter({ hasText: reason });
    await expect(mine.getByText('Approved')).toBeVisible();
    await mine.getByRole('button', { name: 'Cancel' }).click();
    dialog = teacher.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Plans changed');
    await dialog.getByRole('button', { name: 'Cancel leave' }).click();
    await expect(toast(teacher, 'Leave cancelled')).toBeVisible();
    await hr.close();
    await teacher.close();
  });

  test('HR prepares payroll but cannot finalize it', async ({ browser }) => {
    const hr = await browser.newPage({ storageState: storageFor('hrManager') });
    const finance = await browser.newPage({ storageState: storageFor('financeManager') });
    await hr.goto('/payroll');
    await finance.goto('/payroll');
    // Clean up after an earlier interrupted run of this test.
    const left = await apiCall(hr, 'GET', `/payroll-runs?period=${month.value}&pageSize=100`);
    for (const r of left.json?.items ?? []) {
      if (r.note !== NOTE) continue;
      if (r.status === 'DRAFT') await apiCall(hr, 'DELETE', `/payroll-runs/${r.id}`);
      if (r.status === 'FINALIZED') await apiCall(finance, 'POST', `/payroll-runs/${r.id}/reverse`, { reason: 'Clean up an interrupted test run' });
    }
    await finance.close();

    await hr.getByRole('button', { name: 'Prepare payroll' }).click();
    const dialog = hr.getByRole('dialog');
    const campus = dialog.getByLabel('Campus');
    if (await campus.isVisible()) await selectByText(campus, 'Crescent Main Campus');
    await dialog.getByLabel('Month').fill(month.value);
    await dialog.getByLabel('Note (optional)').fill(NOTE);
    await dialog.getByRole('button', { name: 'Prepare payroll' }).click();
    await expect(toast(hr, /Payroll PR-\d{4}-\d{4} prepared · \d+ employees/)).toBeVisible();
    // The first visit compiles the route in dev mode, which can take a while.
    await hr.waitForURL(/\/payroll\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    await expect(hr.getByRole('heading', { level: 1 })).toHaveText(`Payroll · ${month.label}`, { timeout: 60_000 });
    await expect(hr.getByText('Omar Farooq')).toBeVisible();
    await expect(hr.getByRole('button', { name: 'Finalize' })).toHaveCount(0);
    runUrl = hr.url();
    await hr.close();
  });

  test('the finance manager finalizes, the teacher sees the payslip, then the payroll is reversed', async ({ browser }) => {
    const finance = await browser.newPage({ storageState: storageFor('financeManager') });
    await finance.goto(runUrl);
    await finance.getByRole('button', { name: 'Finalize' }).click();
    await finance.getByRole('dialog').getByRole('button', { name: 'Finalize payroll' }).click();
    await expect(toast(finance, /Payroll PR-\d{4}-\d{4} finalized/)).toBeVisible();
    await expect(finance.getByText('Finalized by')).toBeVisible();

    const teacher = await browser.newPage({ storageState: storageFor('teacher') });
    await teacher.goto('/hr/me');
    await teacher.getByRole('link', { name: month.label }).first().click();
    await expect(teacher.getByText(`Payslip · ${month.label}`)).toBeVisible();
    await expect(teacher.getByText('Net pay')).toBeVisible();
    await expect(teacher.getByText('Basic salary')).toBeVisible();
    await teacher.close();

    await finance.getByRole('button', { name: 'Reverse' }).click();
    const dialog = finance.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Recalculating after a late attendance correction');
    await dialog.getByRole('button', { name: 'Reverse payroll' }).click();
    await expect(toast(finance, /Payroll PR-\d{4}-\d{4} reversed/)).toBeVisible();
    await expect(finance.getByText(/This payroll was reversed/)).toBeVisible();
    // The books stay balanced; the reversal is its own journal (the expense nets back to zero).
    await finance.goto('/finance?tab=journals');
    await expect(finance.getByText(/Payroll reversed/).first()).toBeVisible();
    await finance.goto('/finance?tab=trial-balance');
    await expect(finance.getByText('Balanced', { exact: true })).toBeVisible();
    await finance.close();
  });
});
