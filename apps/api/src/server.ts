import type { Server } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { checkDatabaseConnection, closePool } from './db/pool.js';
import { startMaintenanceJobs } from './jobs/maintenance.js';

/**
 * Process lifecycle.
 *
 * Boot order matters: verify the database *before* binding the port, so a
 * misconfigured instance fails its deploy instead of accepting traffic it
 * cannot serve.
 *
 * Shutdown is graceful and bounded: stop accepting connections, let in-flight
 * requests finish, close the pool, and hard-exit if any of that stalls past the
 * timeout — an orchestrator will SIGKILL us anyway, and a clean log line beats
 * a mysterious kill.
 */

const SHUTDOWN_TIMEOUT_MS = 15_000;

async function bootstrap(): Promise<void> {
  await checkDatabaseConnection();
  logger.info('Database connection verified');

  const app = createApp();
  const stopJobs = startMaintenanceJobs();

  const server: Server = app.listen(env.PORT, () => {
    logger.info(
      { port: env.PORT, env: env.NODE_ENV, docs: `http://localhost:${env.PORT}/api-docs` },
      'EstateHub API listening',
    );
  });

  // Bound how long a slow client can hold a socket open.
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000; // must exceed a typical ALB's 60s idle timeout

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');

    const forceExit = setTimeout(() => {
      logger.error('Graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    stopJobs();

    await new Promise<void>((resolveClose) => {
      server.close(() => {
        resolveClose();
      });
    });

    await closePool();
    logger.info('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // An unhandled rejection leaves the process in an unknown state. Log it with
  // full context, then shut down cleanly and let the orchestrator restart us —
  // that is strictly safer than limping along with corrupted invariants.
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'Unhandled promise rejection');
    void shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start the API');
  process.exit(1);
});
