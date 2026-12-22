import { existsSync } from 'node:fs';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

if (existsSync('.env')) process.loadEnvFile('.env');

const testDatabaseUrl =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@localhost:5433/school_erp_test';

export default defineConfig({
  // SWC emits decorator metadata, which NestJS dependency injection relies on.
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['test/**/*.int.test.ts'],
          environment: 'node',
          globalSetup: ['test/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: testDatabaseUrl,
            TEST_DATABASE_URL: testDatabaseUrl,
            MAIL_TRANSPORT: 'log',
            SMS_PROVIDER: 'log',
            WHATSAPP_PROVIDER: 'none',
            NOTIFICATIONS_DISPATCH_SECONDS: '0',
            COOKIE_SECURE: 'false',
            RATE_LIMIT_PER_MINUTE: '100000',
            AUTH_RATE_LIMIT_PER_MINUTE: '100000',
            LOGIN_MAX_ATTEMPTS: '5',
            LOGIN_LOCKOUT_MINUTES: '15',
            APP_URL: 'http://localhost:3000',
            MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
          },
        },
      },
    ],
  },
});
