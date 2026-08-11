/**
 * The env module validates and freezes configuration at import time and calls
 * `process.exit(1)` when it is invalid. Tests therefore need a complete, valid
 * environment in place *before* any application module is imported — which is
 * exactly what a Vitest `setupFiles` entry guarantees.
 *
 * These values are deliberately fake: the unit tests here never open a socket
 * to Postgres.
 */
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgres://estatehub:estatehub@localhost:5432/estatehub_test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough-000000';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-long-enough-00000';
process.env.LOG_LEVEL = 'silent';
process.env.COOKIE_SECURE = 'false';
