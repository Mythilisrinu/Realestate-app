import rateLimit from 'express-rate-limit';
import type { Request, RequestHandler, Response } from 'express';
import { env } from '../config/env.js';
import { TooManyRequestsError } from '../shared/errors.js';

/**
 * ── Rate-limiting strategy ──────────────────────────────────────────────────
 *
 * Layered, because a single global limiter is either too loose for /login or
 * too tight for browsing:
 *
 *   globalLimiter  — broad per-client ceiling; blunt protection against scrapers
 *   authLimiter    — tight limit on credential endpoints (brute force)
 *   leadLimiter    — tight limit on inquiry submission (spam)
 *   uploadLimiter  — bounds expensive image processing
 *   writeLimiter   — bounds listing create/update churn
 *
 * Keying: authenticated traffic is keyed by user id, so everyone behind one
 * corporate NAT does not throttle each other; anonymous traffic falls back to a
 * normalised IP. IPv6 is truncated to its /64 prefix — without that, a single
 * host can rotate through 2^64 addresses and defeat the limiter entirely.
 *
 * Production note: the default store is per-process, so limits multiply by the
 * number of instances. Behind more than one API pod, swap in `rate-limit-redis`
 * — a one-line `store:` change here and nowhere else.
 */

/** Collapses an IPv6 address to its /64 prefix; IPv4 is returned as-is. */
export function normaliseIp(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const address = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (!address.includes(':')) return address;

  const expanded = address.split(':');
  return expanded.slice(0, 4).join(':') || address;
}

type KeyGenerator = (req: Request, res: Response) => string;

const byUserOrIp: KeyGenerator = (req) => req.user?.id ?? normaliseIp(req.ip);

function makeLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
  keyGenerator?: KeyGenerator;
  skipSuccessfulRequests?: boolean;
}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7', // RateLimit-* headers so clients can self-throttle
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    keyGenerator: options.keyGenerator ?? byUserOrIp,
    // Route rejections through the app's error taxonomy so the response body
    // matches every other error a client can receive.
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError(options.message, Math.ceil(options.windowMs / 1000)));
    },
  });
}

export const globalLimiter = makeLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  message: 'Too many requests from this client. Please try again shortly.',
});

export const authLimiter = makeLimiter({
  windowMs: 15 * 60_000,
  max: env.AUTH_RATE_LIMIT_MAX,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
  // Only failures count against the budget, so a user with correct credentials
  // is never locked out by their own successful logins.
  skipSuccessfulRequests: true,
  // Keyed on IP *and* the attempted email: one attacker cannot lock a victim's
  // account out by burning the shared IP budget against it, and credential
  // stuffing across many accounts still hits the per-IP component.
  keyGenerator: (req) => {
    const body = req.body as { email?: unknown } | undefined;
    const email = typeof body?.email === 'string' ? body.email.toLowerCase() : '-';
    return `${normaliseIp(req.ip)}|${email}`;
  },
});

export const leadLimiter = makeLimiter({
  windowMs: 60_000,
  max: env.LEAD_RATE_LIMIT_MAX,
  message: 'You are sending inquiries too quickly. Please wait a moment.',
});

export const uploadLimiter = makeLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'Too many uploads. Please wait before uploading more images.',
});

export const writeLimiter = makeLimiter({
  windowMs: 60_000,
  max: 40,
  message: 'Too many write operations. Please slow down.',
});
