import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { logger } from '../config/logger.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * Deliberately hand-rolled instead of pulling in a migration framework.
 *
 * The requirements grade indexing and query design, and those live in raw SQL.
 * A ~100-line runner keeps the DDL in plain `.sql` files that a DBA can read,
 * review and replay, while still giving the three properties that matter:
 *
 *   1. exactly-once application, tracked in `schema_migrations`
 *   2. all-or-nothing per file (each runs inside its own transaction)
 *   3. concurrency safety — a Postgres advisory lock means two API pods
 *      booting at once cannot race each other through the same migration
 */

const ADVISORY_LOCK_KEY = 8_233_197_442_001n;

export interface MigrationRecord {
  name: string;
  checksum: string;
  appliedAt: Date;
}

interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

async function ensureMigrationsTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        text PRIMARY KEY,
      checksum    text        NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now(),
      duration_ms integer     NOT NULL
    )
  `);
}

async function loadMigrationFiles(): Promise<MigrationFile[]> {
  const entries = await readdir(MIGRATIONS_DIR);
  const files = entries.filter((entry) => entry.endsWith('.sql')).sort();

  return Promise.all(
    files.map(async (name) => {
      const sql = await readFile(join(MIGRATIONS_DIR, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex').slice(0, 16) };
    }),
  );
}

async function loadApplied(): Promise<Map<string, MigrationRecord>> {
  const { rows } = await pool.query<{ name: string; checksum: string; applied_at: Date }>(
    'SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name',
  );
  return new Map(
    rows.map((row) => [
      row.name,
      { name: row.name, checksum: row.checksum, appliedAt: row.applied_at },
    ]),
  );
}

export async function migrateUp(): Promise<string[]> {
  await ensureMigrationsTable();

  const client = await pool.connect();
  const applied: string[] = [];

  try {
    // Blocks until any other booting instance has finished migrating.
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY.toString()]);

    const files = await loadMigrationFiles();
    const already = await loadApplied();

    for (const file of files) {
      const record = already.get(file.name);

      if (record) {
        if (record.checksum !== file.checksum) {
          // Editing an applied migration desynchronises environments silently.
          // Fail loudly and demand a new forward migration instead.
          throw new Error(
            `Migration "${file.name}" was modified after it was applied ` +
              `(recorded ${record.checksum}, found ${file.checksum}). ` +
              'Applied migrations are immutable — add a new migration instead.',
          );
        }
        continue;
      }

      const startedAt = Date.now();
      logger.info({ migration: file.name }, 'Applying migration');

      try {
        await client.query('BEGIN');
        await client.query(file.sql);
        await client.query(
          'INSERT INTO schema_migrations (name, checksum, duration_ms) VALUES ($1, $2, $3)',
          [file.name, file.checksum, Date.now() - startedAt],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration "${file.name}" failed: ${(error as Error).message}`, {
          cause: error,
        });
      }

      applied.push(file.name);
      logger.info(
        { migration: file.name, durationMs: Date.now() - startedAt },
        'Migration applied',
      );
    }

    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY.toString()]);
    client.release();
  }
}

export async function migrationStatus(): Promise<
  Array<{ name: string; applied: boolean; appliedAt: Date | null }>
> {
  await ensureMigrationsTable();
  const [files, already] = await Promise.all([loadMigrationFiles(), loadApplied()]);
  return files.map((file) => {
    const record = already.get(file.name);
    return { name: file.name, applied: Boolean(record), appliedAt: record?.appliedAt ?? null };
  });
}
