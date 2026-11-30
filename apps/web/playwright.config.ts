import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against the full stack (Next.js + NestJS + PostgreSQL) with the demo seed.
 * Start the stack first (`pnpm db:start`, API, web) or let `webServer` start it.
 * Tests create uniquely named records so they can run repeatedly against the same database.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    navigationTimeout: 60_000,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'], testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, dependencies: ['setup'], testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    { command: 'node ../api/dist/main.js', url: 'http://localhost:4000/health', reuseExistingServer: true, cwd: '../api', timeout: 60_000 },
    { command: 'npx next dev --port 3000', url: 'http://localhost:3000/login', reuseExistingServer: true, timeout: 180_000 },
  ],
});
