import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors.js';
import type { AuthenticatedUser, UserRole } from './auth.types.js';

/**
 * ── Token strategy ──────────────────────────────────────────────────────────
 *
 * Access token — a short-lived (15 min) stateless HS256 JWT carried in the
 *   `Authorization: Bearer` header. Stateless means the hot path (every
 *   protected request) verifies a signature instead of hitting Postgres. The
 *   short TTL bounds the damage of a leak, since there is no revocation list.
 *
 * Refresh token — a 48-byte opaque random string, *not* a JWT. Nothing is
 *   encoded in it, so it carries no claims to tamper with; it is a pointer to a
 *   row. Only an HMAC-SHA256 digest is persisted, keyed by JWT_REFRESH_SECRET,
 *   so a leaked database dump does not yield usable sessions. It is delivered
 *   in an httpOnly, SameSite=Lax cookie scoped to the auth routes, which puts
 *   it out of reach of XSS and of CSRF on every other endpoint.
 *
 * Rotation + reuse detection — each refresh consumes its token and issues a
 *   new one in the same "family". Presenting an already-consumed token means it
 *   was stolen, so the entire family is revoked (see auth.service).
 */

const ISSUER = 'estatehub-api';
const AUDIENCE = 'estatehub-web';

export interface AccessTokenClaims extends JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  typ: 'access';
}

export function signAccessToken(user: AuthenticatedUser): { token: string; expiresIn: number } {
  const options: SignOptions = {
    expiresIn: env.ACCESS_TOKEN_TTL as SignOptions['expiresIn'],
    issuer: ISSUER,
    audience: AUDIENCE,
    subject: user.id,
    algorithm: 'HS256',
  };

  const token = jwt.sign(
    { email: user.email, role: user.role, typ: 'access' },
    env.JWT_ACCESS_SECRET,
    options,
  );

  return { token, expiresIn: decodeExpiry(token) };
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: ISSUER,
      audience: AUDIENCE,
      // Pinning the algorithm blocks the classic `alg: none` / RS256→HS256
      // confusion attacks.
      algorithms: ['HS256'],
    }) as AccessTokenClaims;

    if (claims.typ !== 'access') {
      throw new UnauthorizedError('Token is not an access token.');
    }
    return claims;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      // A distinct code lets the client refresh silently instead of logging out.
      throw new UnauthorizedError('Access token has expired.', 'TOKEN_EXPIRED');
    }
    if (error instanceof UnauthorizedError) throw error;
    throw new UnauthorizedError('Access token is invalid.');
  }
}

/** Mints an opaque refresh token plus the digest that goes to the database. */
export function issueRefreshToken(): { token: string; hash: string; expiresAt: Date } {
  const token = randomBytes(48).toString('base64url');
  return {
    token,
    hash: hashRefreshToken(token),
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
  };
}

export function hashRefreshToken(token: string): string {
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(token).digest('hex');
}

/** Length-safe constant-time comparison, for any hash we compare in-process. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function decodeExpiry(token: string): number {
  const decoded = jwt.decode(token) as JwtPayload | null;
  if (!decoded?.exp) return 0;
  return Math.max(decoded.exp - Math.floor(Date.now() / 1000), 0);
}
