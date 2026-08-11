import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import { logger } from '../config/logger.js';

/**
 * Assigns (or adopts) a correlation id per request.
 *
 * Honouring an inbound `X-Request-Id` lets a trace survive the hop from the
 * Next.js server to this API, so one id ties together the browser request, the
 * SSR render and the database query logs.
 */
export const requestId: RequestHandler = (req, res, next) => {
  const inbound = req.header('x-request-id');
  req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};

export const httpLogger = pinoHttp({
  logger,
  genReqId: (req: IncomingMessage) => (req as { id?: string }).id ?? randomUUID(),
  // Health checks would otherwise drown out real traffic at info level.
  autoLogging: {
    ignore: (req: IncomingMessage) => req.url === '/health' || req.url === '/health/live',
  },
  customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req: (req: IncomingMessage & { id?: string }) => ({
      id: req.id,
      method: req.method,
      url: req.url,
    }),
    res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
  },
});
