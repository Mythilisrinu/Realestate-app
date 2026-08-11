import type { RequestHandler } from 'express';
import { ForbiddenError, UnauthorizedError } from '../shared/errors.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import type { UserRole } from '../modules/auth/auth.types.js';

/**
 * ── Middleware architecture ─────────────────────────────────────────────────
 *
 * Three composable pieces instead of one flag-driven mega-middleware:
 *
 *   authenticate      — 401 unless a valid access token is present
 *   optionalAuth      — attaches the user if a token is present, never rejects
 *   requireRole(...)  — 403 unless the (already authenticated) user has a role
 *
 * Routes then read as a policy declaration:
 *   router.post('/', authenticate, validate(schema), handler)
 *
 * Verification is signature-only: no database round-trip on the hot path. The
 * trade-off is that a deactivated user keeps access until their 15-minute token
 * expires, which is why deactivation also revokes refresh tokens.
 */

function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!token || scheme?.toLowerCase() !== 'bearer') return null;
  return token.trim() || null;
}

export const authenticate: RequestHandler = (req, _res, next) => {
  const token = extractBearer(req.header('authorization'));

  if (!token) {
    next(new UnauthorizedError('A bearer access token is required.'));
    return;
  }

  try {
    const claims = verifyAccessToken(token);
    req.user = { id: claims.sub, email: claims.email, role: claims.role };
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Used by endpoints whose *response* depends on who is asking but which must
 * still serve anonymous traffic — e.g. the property detail page hides the
 * owner's phone number from guests but shows "you own this" to the owner.
 */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  const token = extractBearer(req.header('authorization'));
  if (!token) {
    next();
    return;
  }

  try {
    const claims = verifyAccessToken(token);
    req.user = { id: claims.sub, email: claims.email, role: claims.role };
  } catch {
    // An expired or bogus token on a public route degrades to anonymous rather
    // than failing the request.
  }
  next();
};

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication is required.'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new ForbiddenError('Your account does not have access to this resource.'));
      return;
    }
    next();
  };
}

/** Narrowing helper so handlers do not repeat the same non-null assertion. */
export function requireUser(req: { user?: { id: string; email: string; role: UserRole } }): {
  id: string;
  email: string;
  role: UserRole;
} {
  if (!req.user) {
    // Reachable only if a route forgot `authenticate` — fail loudly, not silently.
    throw new UnauthorizedError('Authentication is required.');
  }
  return req.user;
}
