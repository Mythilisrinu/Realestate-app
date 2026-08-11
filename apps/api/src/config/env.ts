import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment is parsed and validated exactly once, at process boot.
 *
 * Failing fast here means the rest of the codebase can treat configuration as a
 * fully-typed, always-present value instead of sprinkling `process.env.X!`
 * assertions (and discovering a missing secret only when the first request
 * arrives in production).
 */

const booleanish = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().max(200).default(20),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

    // Secrets are length-checked: a 12-character HS256 secret is brute-forceable.
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().max(365).default(30),
    COOKIE_DOMAIN: z.string().default('localhost'),
    COOKIE_SECURE: booleanish.default('false'),

    CORS_ORIGINS: csv.default('http://localhost:3000'),

    STORAGE_DRIVER: z.enum(['local']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./storage'),
    STORAGE_PUBLIC_URL: z.string().url().default('http://localhost:4000/static'),
    MAX_UPLOAD_SIZE_MB: z.coerce.number().int().positive().max(50).default(8),
    MAX_IMAGES_PER_PROPERTY: z.coerce.number().int().positive().max(50).default(15),

    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    LEAD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    LEAD_DAILY_QUOTA: z.coerce.number().int().positive().default(20),

    SEED_PROPERTIES: z.coerce.number().int().positive().default(60_000),
    SEED_USERS: z.coerce.number().int().positive().default(400),
    SEED_IMAGE_BASE_URL: z.string().url().default('https://picsum.photos'),
  })
  .superRefine((value, ctx) => {
    if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message:
          'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET, otherwise a leaked ' +
          'access token can be replayed as a refresh token.',
      });
    }
    if (value.NODE_ENV === 'production' && !value.COOKIE_SECURE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['COOKIE_SECURE'],
        message: 'COOKIE_SECURE must be true in production.',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    // Deliberately not the logger: the logger itself depends on this module.
    console.error(`Invalid environment configuration:\n${details}`);
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
