import { mkdirSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { storageFor, type ACCOUNTS } from './helpers';

/**
 * Automated accessibility check (axe-core, WCAG 2.1 A and AA rules) of the main pages for several roles, in the
 * light and the dark theme. Serious and critical violations fail the test; moderate and minor ones are listed in
 * test-results/a11y/<name>.json. Automated rules find roughly a third of real problems: keyboard use and screen
 * readers still need a manual check.
 */
const PAGES: { role: keyof typeof ACCOUNTS | null; path: string; name: string }[] = [
  { role: null, path: '/login', name: 'login' },
  { role: 'orgAdmin', path: '/dashboard', name: 'dashboard (org admin)' },
  { role: 'orgAdmin', path: '/students', name: 'students (org admin)' },
  { role: 'orgAdmin', path: '/attendance', name: 'attendance (org admin)' },
  { role: 'orgAdmin', path: '/analytics', name: 'analytics (org admin)' },
  { role: 'orgAdmin', path: '/notifications', name: 'notifications (org admin)' },
  { role: 'orgAdmin', path: '/settings/organization', name: 'organization settings' },
  { role: 'teacher', path: '/dashboard', name: 'dashboard (teacher)' },
  { role: 'teacher', path: '/attendance', name: 'attendance (teacher)' },
  { role: 'accountant', path: '/fees', name: 'fees (accountant)' },
  { role: 'hrManager', path: '/hr', name: 'HR (HR manager)' },
  { role: 'librarian', path: '/library', name: 'library (librarian)' },
];

async function settle(page: Page) {
  await expect(page.locator('h1, h2').first()).toBeVisible({ timeout: 60_000 });
  // Let queries finish and skeletons go; the dev server keeps a socket open, so don't wait for network idle.
  await expect(page.locator('[data-slot="skeleton"], .animate-pulse')).toHaveCount(0, { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility (${scheme})`, () => {
    for (const p of PAGES) {
      test(`${p.name} has no serious or critical axe violations`, async ({ browser }) => {
        const context = await browser.newContext({ colorScheme: scheme, ...(p.role ? { storageState: storageFor(p.role) } : {}) });
        const page = await context.newPage();
        await page.goto(p.path);
        await settle(page);
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        const summary = results.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.length,
          targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
          detail: v.nodes[0]?.failureSummary?.split('\n').slice(0, 3).join(' '),
          html: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)),
        }));
        mkdirSync('test-results/a11y', { recursive: true });
        writeFileSync(`test-results/a11y/${scheme}-${p.name.replace(/\W+/g, '-')}.json`, JSON.stringify(summary, null, 2));
        await context.close();
        const blocking = summary.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
      });
    }
  });
}
