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
  /** Anthropic API key for optional AI summaries of aggregate analytics. Unset = AI summaries off. */
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Claude model for AI summaries. */
  AI_SUMMARY_MODEL: z.string().default('claude-opus-5-5'),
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
  if (source === process.env) cached = result.data;
  return result.data;
}

export const ENV = Symbol('ENV');
