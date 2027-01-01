import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  APP_URL: z.url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  SESSION_IDLE_MINUTES: z.coerce.number().positive().default(120),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
  COOKIE_SECURE: bool,
  MAIL_TRANSPORT: z.enum(['log', 'smtp']).default('log'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().default('EduNexus <no-reply@example.com>'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(600),
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  /** Punch pushes accepted per attendance device each minute (in memory, per API server). */
  DEVICE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),
  /** Where rate-limit counters live: `memory` (one API server) or `postgres` (shared by several servers). */
  RATE_LIMIT_STORE: z.enum(['memory', 'postgres']).default('memory'),
  /** Python interpreter with OR-Tools installed (default: services/timetable-solver/.venv). */
  TIMETABLE_SOLVER_PYTHON: z.string().optional(),
  /** Path to services/timetable-solver/solver.py (default: found from the repository root). */
  TIMETABLE_SOLVER_SCRIPT: z.string().optional(),
  /** SMS / WhatsApp delivery: `none` = off, `log` = development outbox (nothing is delivered), `twilio` = Twilio REST API. */
  SMS_PROVIDER: z.enum(['none', 'log', 'twilio']).default('none'),
  WHATSAPP_PROVIDER: z.enum(['none', 'log', 'twilio']).default('none'),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  /** Sender number for SMS (E.164, e.g. +15551234567). */
  SMS_FROM: z.string().optional(),
  /** Sender for WhatsApp, e.g. whatsapp:+14155238886. */
  WHATSAPP_FROM: z.string().optional(),
  /** How often queued notifications and scheduled announcements are processed (0 = never, e.g. in tests). */
  NOTIFICATIONS_DISPATCH_SECONDS: z.coerce.number().int().min(0).default(15),
  /** 32 random bytes in base64 that protect authenticator secrets. Unset = two-step sign-in can't be turned on. */
  MFA_ENCRYPTION_KEY: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .refine((v) => !v || Buffer.from(v, 'base64').length === 32, 'Use 32 random bytes in base64'),
  /** Private folder for uploaded documents. In production, put it on a disk that is kept and backed up. */
  DOCUMENTS_DIR: z.string().min(1).default('.data/documents'),
  /** Where new uploads go: `local` (DOCUMENTS_DIR) or `s3` (an S3-compatible bucket: AWS S3, MinIO, Cloudflare R2). */
  DOCUMENTS_STORAGE: z.enum(['local', 's3']).default('local'),
  /** S3 endpoint, e.g. http://localhost:9000 (MinIO) or https://<account>.r2.cloudflarestorage.com. Default: AWS for S3_REGION. */
  S3_ENDPOINT: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/\/+$/, '') : undefined))
    .pipe(z.url().optional()),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** Address objects as endpoint/bucket/key (MinIO and most self-hosted stores) instead of bucket.endpoint/key. */
  S3_FORCE_PATH_STYLE: bool,
  /** clamd host for virus scanning of uploads. Unset = uploads are not scanned. */
  CLAMAV_HOST: z.string().optional().transform((v) => (v ? v : undefined)),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  /** How long to wait for the scanner before refusing the upload. */
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  /** Days of vehicle positions to keep; older ones are deleted every hour. */
  VEHICLE_LOCATION_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  /** Most location requests one tracking device may send per minute. */
  VEHICLE_LOCATION_RATE_PER_MINUTE: z.coerce.number().int().min(1).max(6000).default(60),
  /** Anthropic API key for optional AI summaries of aggregate analytics. Unset = AI summaries off. */
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Claude model for AI summaries. */
  AI_SUMMARY_MODEL: z.string().default('claude-opus-5-5'),
  /** Online fee payments: `none` = off (default), `stripe` = Stripe Checkout (needs the two Stripe keys below). */
  PAYMENT_PROVIDER: z.enum(['none', 'stripe']).default('none'),
  /** Stripe secret API key (sk_live_… or sk_test_…). Never logged or sent to the browser. */
  STRIPE_SECRET_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  /** Signing secret of the Stripe webhook endpoint (whsec_…), used to verify every webhook. */
  STRIPE_WEBHOOK_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  /** Where the payer lands after paying or cancelling (default: the web app's payment page). */
  PAYMENT_SUCCESS_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
  PAYMENT_CANCEL_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Parse and validate environment variables once; fail fast with readable errors. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached && source === process.env) return cached;
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (result.data.NODE_ENV === 'production' && !result.data.COOKIE_SECURE) {
    throw new Error('COOKIE_SECURE must be true in production');
  }
  if (result.data.DOCUMENTS_STORAGE === 's3') {
    const missing = (['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const).filter((k) => !result.data[k]);
    if (missing.length) throw new Error(`DOCUMENTS_STORAGE=s3 needs ${missing.join(', ')}`);
  }
  if (source === process.env) cached = result.data;
  return result.data;
}

export const ENV = Symbol('ENV');
