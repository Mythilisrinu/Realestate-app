import { query } from '../db/pool.js';
import { logger } from '../config/logger.js';

/**
 * In-process housekeeping.
 *
 * Deliberately simple: two periodic statements on `setInterval`, `unref`'d so
 * they never hold the event loop open during shutdown. That is the right size
 * for this workload — a job queue (BullMQ/pg-boss) is warranted once tasks need
 * retries, visibility or coordination across instances, and both tasks below
 * are idempotent so running them on every pod is harmless.
 */

const REFRESH_STATS_INTERVAL_MS = 5 * 60_000;
const PURGE_TOKENS_INTERVAL_MS = 60 * 60_000;

export function startMaintenanceJobs(): () => void {
  const timers: NodeJS.Timeout[] = [];

  const schedule = (intervalMs: number, name: string, task: () => Promise<void>) => {
    const run = () => {
      task().catch((error: unknown) => {
        // A failed background task must never take the process down.
        logger.error({ err: error, job: name }, 'Maintenance job failed');
      });
    };
    const timer = setInterval(run, intervalMs);
    timer.unref();
    timers.push(timer);
  };

  schedule(REFRESH_STATS_INTERVAL_MS, 'refresh-city-stats', async () => {
    await query('SELECT refresh_city_listing_stats()');
    logger.debug('Refreshed city_listing_stats');
  });

  schedule(PURGE_TOKENS_INTERVAL_MS, 'purge-refresh-tokens', async () => {
    const { rows } = await query<{ purge_expired_refresh_tokens: number }>(
      'SELECT purge_expired_refresh_tokens(7)',
    );
    const deleted = rows[0]?.purge_expired_refresh_tokens ?? 0;
    if (deleted > 0) logger.info({ deleted }, 'Purged expired refresh tokens');
  });

  return () => {
    for (const timer of timers) clearInterval(timer);
  };
}
