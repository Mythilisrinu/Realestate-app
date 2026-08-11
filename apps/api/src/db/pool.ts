import pg from 'pg';
import { env, isProduction } from '../config/env.js';
import { logger } from '../config/logger.js';

const { Pool, types } = pg;

/**
 * PostgreSQL `numeric` (OID 1700) arrives as a string because it can exceed the
 * precision of an IEEE-754 double. Prices in this domain top out well below
 * 2^53, so parsing to `number` here keeps the API contract simple. If the
 * product ever needs exact decimal arithmetic (invoicing, ledgers), remove this
 * override and switch to a decimal library — do not silently keep floats.
 */
types.setTypeParser(types.builtins.NUMERIC, (value) => Number.parseFloat(value));
// `bigint` from COUNT(*) — safe for row counts, same reasoning.
types.setTypeParser(types.builtins.INT8, (value) => Number.parseInt(value, 10));

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: env.DATABASE_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  // A runaway query must never hold a pooled connection hostage.
  statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
  query_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
  application_name: 'estatehub-api',
  ...(isProduction ? { ssl: { rejectUnauthorized: false } } : {}),
});

pool.on('error', (error) => {
  // Emitted for idle clients dropped by the server; the pool recovers on its own.
  logger.error({ err: error }, 'Unexpected PostgreSQL pool error');
});

export type QueryParams = ReadonlyArray<unknown>;

/**
 * Thin wrapper around `pool.query` that adds slow-query telemetry.
 * Every call site passes parameterised SQL — string interpolation into SQL is
 * banned in this codebase.
 */
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: QueryParams,
): Promise<pg.QueryResult<T>> {
  const startedAt = process.hrtime.bigint();
  try {
    return await pool.query<T>(text, params as unknown[]);
  } finally {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    if (durationMs > 200) {
      logger.warn({ durationMs: Math.round(durationMs), sql: squash(text) }, 'Slow query');
    } else {
      logger.trace({ durationMs: Math.round(durationMs), sql: squash(text) }, 'Query');
    }
  }
}

/** Convenience for the very common "expect zero or one row" shape. */
export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: QueryParams,
): Promise<T | null> {
  const result = await query<T>(text, params);
  return result.rows[0] ?? null;
}

/**
 * Runs `handler` inside a transaction, dedicating one pooled client to it.
 * Rolls back on any thrown error and always releases the client.
 */
export async function withTransaction<T>(
  handler: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await handler(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      logger.error({ err: rollbackError }, 'Transaction rollback failed');
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabaseConnection(): Promise<void> {
  await pool.query('SELECT 1');
}

export async function closePool(): Promise<void> {
  await pool.end();
}

function squash(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim().slice(0, 300);
}
