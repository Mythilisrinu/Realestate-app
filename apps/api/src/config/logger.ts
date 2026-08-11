import pino from 'pino';
import { env, isProduction } from './env.js';

/**
 * Structured JSON logs in production (ingestible by Loki/Datadog/CloudWatch),
 * human-readable output locally.
 *
 * `redact` is not optional plumbing — it is the single place that stops
 * passwords, tokens and cookies from being written to a log aggregator.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.confirmPassword',
      '*.refreshToken',
      '*.accessToken',
    ],
    censor: '[redacted]',
  },
  base: { service: 'estatehub-api' },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' },
        },
      }),
});

export type Logger = typeof logger;
