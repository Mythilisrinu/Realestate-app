import { Router } from 'express';
import { checkDatabaseConnection, pool } from '../../db/pool.js';
import { asyncHandler } from '../../shared/http.js';

export const healthRouter: Router = Router();

/**
 * Two distinct probes, because Kubernetes treats them differently:
 *
 *   /health/live  — liveness. "Is the process alive?" Must not touch
 *                   dependencies: a database blip would otherwise cause the
 *                   orchestrator to kill healthy pods and make an outage worse.
 *   /health       — readiness. "Can this instance serve traffic?" Checks the
 *                   database, so a pod with a broken pool is pulled out of the
 *                   load balancer instead of returning 500s.
 */

healthRouter.get('/live', (_req, res) => {
  res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
});

healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const startedAt = process.hrtime.bigint();

    try {
      await checkDatabaseConnection();
    } catch (error) {
      res.status(503).json({
        status: 'unavailable',
        checks: { database: { status: 'down', error: (error as Error).message } },
      });
      return;
    }

    res.json({
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      checks: {
        database: {
          status: 'up',
          latencyMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6),
          pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        },
      },
    });
  }),
);
